"""Durable background jobs: idempotent submit, leased work, retries, cancellation and recovery.

A job is one record. Workers claim it under a lease; a worker that dies leaves the lease to
expire, and the next claim picks the job up again (recovery). Failures retry with backoff up
to `max_attempts`, then the job is parked as dead-lettered for a person to inspect. The same
idempotency key from the same owner always returns the same job, so a retried request never
starts the work twice. Stores: a file store for the local server and tests, and DynamoDB.
"""
import hashlib
import json
import os
import re
import tempfile
import threading
import time

STATES = ('queued', 'running', 'done', 'failed', 'cancelled')
FINAL = ('done', 'failed', 'cancelled')
LEASE_SECONDS = 120
MAX_ATTEMPTS = 3


class Retry(Exception):
    """A temporary failure: the job is retried."""


def job_id(owner, kind, key):
    return hashlib.sha256(f'{owner}\x1f{kind}\x1f{key}'.encode()).hexdigest()[:32]


class FileStore:
    """One JSON file per job. Writes are atomic renames; a lock guards check-and-set."""

    def __init__(self, folder):
        self.folder = folder
        os.makedirs(folder, exist_ok=True)
        self.lock = threading.Lock()

    def path(self, job):
        if not re.fullmatch('[0-9a-f]{32}', job):
            raise ValueError('Invalid job.')
        return os.path.join(self.folder, job + '.json')

    def get(self, job):
        try:
            with open(self.path(job), encoding='utf-8') as handle:
                return json.load(handle)
        except FileNotFoundError:
            return None

    def put(self, record):
        handle, temporary = tempfile.mkstemp(dir=self.folder)
        with os.fdopen(handle, 'w', encoding='utf-8') as out:
            json.dump(record, out, ensure_ascii=False)
        os.replace(temporary, self.path(record['id']))

    def update(self, job, change):
        """Apply change(record) -> record or None atomically. Returns the stored record."""
        with self.lock:
            record = self.get(job)
            changed = change(record)
            if changed is not None:
                self.put(changed)
                return changed
            return record

    def all(self):
        for name in os.listdir(self.folder):
            if re.fullmatch('[0-9a-f]{32}\\.json', name):
                record = self.get(name[:-5])
                if record:
                    yield record


class DynamoStore:
    """The same contract on DynamoDB, using a version attribute for compare-and-set."""

    def __init__(self, table, client=None):
        import boto3
        from boto3.dynamodb.types import TypeDeserializer, TypeSerializer
        self.db = client or boto3.client('dynamodb')
        self.table = table
        from decimal import Decimal
        # DynamoDB stores numbers as Decimal; timestamps are floats here.
        self.pack = lambda row: TypeSerializer().serialize(json.loads(json.dumps(row), parse_float=Decimal))['M']
        self.unpack = lambda item: json.loads(json.dumps(TypeDeserializer().deserialize({'M': item}), default=float))

    def get(self, job):
        item = self.db.get_item(TableName=self.table, Key={'job': {'S': 'import/' + job}}, ConsistentRead=True).get('Item')
        return self.unpack(item)['record'] if item else None

    def update(self, job, change):
        from botocore.exceptions import ClientError
        for _ in range(5):
            record = self.get(job)
            changed = change(json.loads(json.dumps(record)) if record else None)
            if changed is None:
                return record
            version = int((record or {}).get('version', 0))
            changed['version'] = version + 1
            condition = ({'ConditionExpression': 'attribute_not_exists(job)'} if record is None else
                         {'ConditionExpression': 'version = :v', 'ExpressionAttributeValues': {':v': {'N': str(version)}}})
            try:
                self.db.put_item(TableName=self.table, Item={'job': {'S': 'import/' + job}, 'version': {'N': str(version + 1)},
                    'expires': {'N': str(int(time.time()) + 7 * 86400)}, 'record': {'M': self.pack(changed)}}, **condition)
                return changed
            except ClientError as exc:
                if exc.response['Error']['Code'] != 'ConditionalCheckFailedException':
                    raise
        raise Retry('The job changed during the update.')


class Jobs:
    def __init__(self, store, clock=time.time):
        self.store, self.clock = store, clock

    def submit(self, owner, kind, payload, key):
        """Same owner, kind and idempotency key: the same job, whatever its state."""
        if not isinstance(key, str) or not 8 <= len(key) <= 128:
            raise ValueError('An idempotency key of 8 to 128 characters is required.')
        job = job_id(owner, kind, key)
        now = self.clock()

        def create(record):
            if record is not None:
                return None
            return {'id': job, 'owner': owner, 'kind': kind, 'payload': payload, 'state': 'queued', 'attempts': 0,
                    'maxAttempts': MAX_ATTEMPTS, 'created': now, 'updated': now, 'notBefore': now, 'history': [['queued', now]]}
        record = self.store.update(job, create)
        if record['payload'] != payload:
            raise ValueError('This idempotency key was already used for a different request.')
        return record

    def view(self, owner, job):
        record = self.store.get(job)
        if not record or record['owner'] != owner:
            return None  # Another owner's job is indistinguishable from a missing one.
        return {k: record.get(k) for k in ('id', 'kind', 'state', 'attempts', 'maxAttempts', 'result', 'error', 'deadLetter', 'cancelRequested')}

    def cancel(self, owner, job):
        def change(record):
            if not record or record['owner'] != owner or record['state'] in FINAL:
                return None
            now = self.clock()
            if record['state'] == 'queued':
                return {**record, 'state': 'cancelled', 'updated': now, 'history': record['history'] + [['cancelled', now]]}
            return {**record, 'cancelRequested': True, 'updated': now}
        return self.view(owner, job) if self.store.update(job, change) else None

    def claim(self, job, worker):
        """Take a queued job, or a running one whose worker's lease has expired."""
        now = self.clock()

        def change(record):
            if not record or record.get('notBefore', 0) > now:
                return None
            stale = record['state'] == 'running' and record.get('leaseUntil', 0) <= now
            if record['state'] != 'queued' and not stale:
                return None
            if record.get('cancelRequested'):
                return {**record, 'state': 'cancelled', 'updated': now, 'history': record['history'] + [['cancelled', now]]}
            if record['attempts'] >= record['maxAttempts']:
                return {**record, 'state': 'failed', 'deadLetter': True, 'error': record.get('error') or 'The job stopped responding.',
                        'updated': now, 'history': record['history'] + [['failed', now]]}
            return {**record, 'state': 'running', 'worker': worker, 'leaseUntil': now + LEASE_SECONDS, 'attempts': record['attempts'] + 1,
                    'updated': now, 'history': record['history'] + [['running' + (' (recovered)' if stale else ''), now]]}
        record = self.store.update(job, change)
        return record if record and record.get('state') == 'running' and record.get('worker') == worker \
            and record.get('leaseUntil', 0) > now else None

    def finish(self, job, worker, result=None, error=None, retry=False):
        now = self.clock()

        def change(record):
            if not record or record['state'] != 'running' or record.get('worker') != worker:
                return None  # A worker that lost its lease must not overwrite the job.
            base = {**record, 'updated': now, 'worker': None, 'leaseUntil': 0}
            if record.get('cancelRequested'):
                return {**base, 'state': 'cancelled', 'history': record['history'] + [['cancelled', now]]}
            if error is None:
                return {**base, 'state': 'done', 'result': result, 'error': None, 'history': record['history'] + [['done', now]]}
            if retry and record['attempts'] < record['maxAttempts']:
                delay = 2 ** record['attempts']
                return {**base, 'state': 'queued', 'error': error, 'notBefore': now + delay, 'history': record['history'] + [['retry', now]]}
            return {**base, 'state': 'failed', 'error': error, 'deadLetter': bool(retry), 'history': record['history'] + [['failed', now]]}
        return self.store.update(job, change)

    def run(self, job, worker, work):
        """Claim, run and settle one job. `work(payload)` raises Retry for temporary failures."""
        record = self.claim(job, worker)
        if not record:
            return None
        try:
            result = work(record['payload'])
        except Retry as exc:
            return self.finish(job, worker, error=str(exc) or 'A temporary error occurred.', retry=True)
        except ValueError as exc:
            return self.finish(job, worker, error=str(exc))
        except Exception:  # noqa: BLE001 - an unexpected failure is retried, then dead-lettered
            return self.finish(job, worker, error='The import failed unexpectedly.', retry=True)
        return self.finish(job, worker, result=result)

    def recover(self, worker, work):
        """After a restart: run every job that is queued and due, or whose lease expired."""
        done = []
        for record in list(getattr(self.store, 'all', lambda: [])()):
            if record['state'] in ('queued', 'running'):
                outcome = self.run(record['id'], worker, work)
                if outcome:
                    done.append(outcome['id'])
        return done
