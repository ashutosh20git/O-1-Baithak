"""Ledger: durable import jobs. Idempotency, retry, dead letter, cancellation, lease recovery."""
import sys
from pathlib import Path
import json
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest
from botocore.exceptions import ClientError

from baithak.jobs import DynamoStore, FileStore, Jobs, LEASE_SECONDS, Retry
import service


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


@pytest.fixture
def jobs(tmp_path):
    clock = Clock()
    return Jobs(FileStore(str(tmp_path)), clock), clock


def test_same_key_returns_the_same_job_and_runs_once(jobs):
    store, _ = jobs
    calls = []
    first = store.submit('owner', 'import', {'key': 'a'}, 'upload-0001')
    again = store.submit('owner', 'import', {'key': 'a'}, 'upload-0001')
    assert first['id'] == again['id']
    store.run(first['id'], 'w1', lambda p: calls.append(p) or {'guests': 1})
    store.run(first['id'], 'w2', lambda p: calls.append(p) or {'guests': 2})
    assert len(calls) == 1 and store.view('owner', first['id'])['result'] == {'guests': 1}
    with pytest.raises(ValueError, match='different request'):
        store.submit('owner', 'import', {'key': 'b'}, 'upload-0001')
    # Another owner with the same key gets a separate job and cannot see the first.
    other = store.submit('other', 'import', {'key': 'a'}, 'upload-0001')
    assert other['id'] != first['id'] and store.view('other', first['id']) is None


def test_temporary_failures_retry_with_backoff_then_dead_letter(jobs):
    store, clock = jobs
    job = store.submit('owner', 'import', {}, 'upload-0002')['id']

    def flaky(payload):
        raise Retry('S3 unavailable')
    assert store.run(job, 'w', flaky)['state'] == 'queued'
    assert store.run(job, 'w', flaky) is None  # not before the backoff delay
    clock.now += 2
    assert store.run(job, 'w', flaky)['state'] == 'queued'
    clock.now += 4
    final = store.run(job, 'w', flaky)
    assert final['state'] == 'failed' and final['deadLetter'] and final['attempts'] == 3


def test_content_errors_fail_once_without_retry(jobs):
    store, _ = jobs
    job = store.submit('owner', 'import', {}, 'upload-0003')['id']

    def bad(payload):
        raise ValueError('No text found in this PDF.')
    final = store.run(job, 'w', bad)
    assert final['state'] == 'failed' and not final.get('deadLetter') and final['attempts'] == 1


def test_cancel_queued_and_running_jobs(jobs):
    store, _ = jobs
    queued = store.submit('owner', 'import', {}, 'upload-0004')['id']
    assert store.cancel('owner', queued)['state'] == 'cancelled'
    assert store.run(queued, 'w', lambda p: 1) is None
    running = store.submit('owner', 'import', {}, 'upload-0005')['id']

    def slow(payload):
        store.cancel('owner', running)  # the planner cancels while it runs
        return {'guests': 400}
    assert store.run(running, 'w', slow)['state'] == 'cancelled'
    assert store.view('owner', running).get('result') is None
    assert store.cancel('intruder', running) is None


def test_a_crashed_worker_is_recovered_after_its_lease(jobs):
    store, clock = jobs
    job = store.submit('owner', 'import', {'key': 'k'}, 'upload-0006')['id']
    assert store.claim(job, 'dead-worker')  # claims, then the process dies
    assert store.recover('new-worker', lambda p: {'ok': True}) == []  # lease still held
    clock.now += LEASE_SECONDS + 1
    assert store.recover('new-worker', lambda p: {'ok': True}) == [job]
    record = store.store.get(job)
    assert record['state'] == 'done' and record['attempts'] == 2 and ['running (recovered)', clock.now] in record['history']
    # The old worker coming back cannot overwrite the recovered result.
    assert store.finish(job, 'dead-worker', result={'stale': True})['result'] == {'ok': True}


def test_dynamo_store_uses_compare_and_set():
    rows = {}
    db = Mock()

    def get_item(Key, **kw):
        return {'Item': rows[Key['job']['S']]} if Key['job']['S'] in rows else {}

    def put_item(Item, ConditionExpression, **kw):
        existing = rows.get(Item['job']['S'])
        if (existing is None) != (ConditionExpression == 'attribute_not_exists(job)') or \
                (existing and kw['ExpressionAttributeValues'][':v']['N'] != existing['version']['N']):
            raise ClientError({'Error': {'Code': 'ConditionalCheckFailedException'}}, 'PutItem')
        rows[Item['job']['S']] = Item
    db.get_item.side_effect = get_item
    db.put_item.side_effect = put_item
    store = Jobs(DynamoStore('jobs', client=db))
    job = store.submit('owner', 'import', {'key': 'k'}, 'upload-0007')['id']
    assert store.run(job, 'w', lambda p: {'guests': 3})['state'] == 'done'
    assert store.view('owner', job)['result'] == {'guests': 3}


def test_service_submit_poll_cancel(tmp_path, monkeypatch):
    monkeypatch.setattr(service, '_jobs', Jobs(FileStore(str(tmp_path))))
    started = []
    key = 'documents/2026/12/' + 'a' * 36 + '.csv'
    code, view = service.import_job('planner', {'action': 'submit', 'key': key, 'idempotencyKey': 'tab-1-upload'}, start=started.append)
    assert code == 202 and view['state'] == 'queued' and started == [view['id']]
    code, again = service.import_job('planner', {'action': 'submit', 'key': key, 'idempotencyKey': 'tab-1-upload'}, start=started.append)
    assert again['id'] == view['id']
    assert service.import_job('planner', {'action': 'poll', 'job': view['id']})[1]['state'] == 'queued'
    assert service.import_job('someone', {'action': 'poll', 'job': view['id']})[0] == 404
    assert service.import_job('planner', {'action': 'cancel', 'job': view['id']})[1]['state'] == 'cancelled'
    assert service.import_job('planner', {'action': 'submit', 'key': '../etc/passwd'})[0] == 400


def test_lambda_runs_jobs_in_a_separate_async_invocation(tmp_path, monkeypatch):
    import lambda_handler
    monkeypatch.setattr(service, '_jobs', Jobs(FileStore(str(tmp_path))))
    invoked = []
    lam = Mock()
    lam.invoke.side_effect = lambda **kw: invoked.append(kw)
    monkeypatch.setattr('boto3.client', lambda name, **kw: lam)
    context = Mock(invoked_function_arn='arn:aws:lambda:x:1:function:stack-ImportFunction-A', aws_request_id='req-1')
    key = 'documents/2026/12/' + 'b' * 36 + '.csv'
    event = {'rawPath': '/api/import-jobs', 'body': json.dumps({'action': 'submit', 'key': key}),
             'requestContext': {'authorizer': {'jwt': {'claims': {'sub': 'planner'}}}}}
    response = lambda_handler.handler(event, context)
    job = json.loads(response['body'])['id']
    assert response['statusCode'] == 202 and invoked[0]['InvocationType'] == 'Event'
    assert json.loads(invoked[0]['Payload']) == {'importJob': job}
    monkeypatch.setattr(service, 'import_document', lambda owner, key: {'guests': [], 'owner': owner})
    assert lambda_handler.handler({'importJob': job}, context) == {'state': 'done'}
    assert lambda_handler.handler({'rawPath': '/api/import-jobs', 'body': '{}'}, context)['statusCode'] == 401
