"""Core operations shared by the local HTTP adapter and Lambda."""
import os
import re
import threading
from botocore.exceptions import ClientError
from baithak.storage import Storage
from baithak.jobs import DynamoStore, FileStore, Jobs, Retry
from baithak.limits import MAX_DOCUMENT_BYTES
from baithak.ingestion import extract
from baithak.guest_graph import build_graph
from solver import solve
from social import score
from neighbors import audit
from baithak.ai import interpret
from baithak.commands import interpret_locally as local_interpretation
from baithak import chat
from baithak.profiles import profile
from venue_options import compare, replacements

class DocumentError(ValueError):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


DOCUMENT_KEY = r'documents/\d{4}/\d{2}/[0-9a-f-]{36}\.(?:xlsx|xlsm|csv|tsv|json|txt|docx|pdf|doc|xls)'


def import_document(owner, key):
    """Read one stored upload and extract its guests. Storage errors are temporary; content errors are not."""
    if not isinstance(key, str) or not re.fullmatch(DOCUMENT_KEY, key):
        raise DocumentError(400, 'Invalid document reference.')
    storage = Storage(os.environ.get('S3_BUCKET', 'baithak-documents-local'))
    storage_key = key.replace('documents/', f'documents/{owner}/', 1) if owner else key
    try:
        data = storage.read(storage_key, MAX_DOCUMENT_BYTES + 1)
    except ClientError as exc:
        if exc.response.get('Error', {}).get('Code') in ('NoSuchKey', '404', 'AccessDenied'):
            raise DocumentError(404, 'The uploaded document was not found. Upload it again.') from exc
        raise Retry('Document storage is unavailable.') from exc
    if len(data) > MAX_DOCUMENT_BYTES:
        raise DocumentError(413, 'Document exceeds the import limit.')
    try:
        result = extract(data, key)
    except ValueError as exc:
        raise DocumentError(422, str(exc)) from exc
    if result['guests'] and not result['unresolved']:
        graph = build_graph(result['guests'])
        result['graphKey'] = storage.save_graph(owner, key, data, graph)
    return result


_jobs = None


def jobs():
    global _jobs
    if _jobs is None:
        table = os.environ.get('IMPORT_JOBS')
        store = DynamoStore(table) if table else FileStore(os.environ.get('JOBS_DIR', os.path.join(os.path.dirname(__file__), '.jobs')))
        _jobs = Jobs(store)
    return _jobs


def run_import(payload):
    try:
        return import_document(payload['owner'], payload['key'])
    except DocumentError as exc:
        raise ValueError(str(exc)) from exc


def import_job(owner, body, start=None):
    """submit (idempotent), poll and cancel. The local server runs the job on a background thread."""
    owner = owner or 'local'
    action = body.get('action')
    try:
        if action == 'submit':
            if not isinstance(body.get('key'), str) or not re.fullmatch(DOCUMENT_KEY, body['key']):
                return 400, {'error': 'Invalid document reference.'}
            record = jobs().submit(owner, 'import', {'owner': owner if owner != 'local' else None, 'key': body['key']},
                                   body.get('idempotencyKey') or body['key'])
            if record['state'] == 'queued':
                (start or background)(record['id'])
            return 202, jobs().view(owner, record['id'])
        if action in ('poll', 'cancel'):
            view = (jobs().view if action == 'poll' else jobs().cancel)(owner, str(body.get('job', '')))
            return (200, view) if view else (404, {'error': 'Import job not found.'})
    except ValueError as exc:
        return 400, {'error': str(exc)}
    return 400, {'error': 'Use submit, poll or cancel.'}


def background(job):
    worker = os.urandom(8).hex()
    threading.Thread(target=lambda: jobs().run(job, worker, run_import), daemon=True).start()


def dispatch(path, body, *, owner=None):
    if path == '/api/solve':
        return 200, solve(body, seconds=20)
    if path == '/api/profiles':
        return profile(body)
    if path == '/api/replacements':
        if not isinstance(body, dict) or not isinstance(body.get('plan'), dict):
            return 400, {'error': 'Select a plan for the replacement.'}
        return 200, replacements(body['plan'], body.get('chairId'), body.get('candidateIds'))
    if path == '/api/social':
        result = score(body)
        seating = {g: c for g, c in (body.get('approved') or {}).items()}
        if seating:
            from baithak import analytics
            result['drama'] = analytics.drama(body, seating)
            result['satisfaction'] = analytics.satisfaction(body, seating, result.get('guestFit'))
            result['accessibility'] = analytics.accessibility(body, seating)
        return 200, result
    if path == '/api/neighbor-audit':
        return 200, audit(body)
    if path == '/api/interpret':
        if body.get('action') == 'graph':
            return 200, chat.read_graph(owner, body)
        model = os.getenv('GEMINI_MODEL_ID') or os.getenv('BEDROCK_MODEL_ID')
        if body.get('action') == 'config':
            if not model:
                # No model configured: instructions are read on this server and shared with nobody.
                return 200, {'provider': 'local', 'models': [], 'shares': False}
            return 200, {'provider': 'gemini' if os.getenv('GEMINI_MODEL_ID') else 'bedrock',
                         'models': [model] if model else [], 'shares': True}
        plan, reply = chat.prepare(body, owner)
        if reply:
            return (422 if 'error' in reply else 200), reply
        if 'conversation' not in plan and (not model or body.get('interpretationProvider') == 'local'):
            return 200, local_interpretation(plan)
        if not model and 'conversation' in plan:
            return 200, {'status': 'answer', 'sources': [], 'message':
                         'Advanced interpretation is unavailable. Try “8 per table”, “No heaters or fans” '
                         'or “Move @1 to table 2”.'}
        if model and not chat.local_budget():
            return 429, {'error': chat.LIMIT_MESSAGE}
        try:
            result = interpret(plan)
        except ValueError as exc:
            if 'conversation' in plan or not re.search(r'unavailable|did not return|unreadable|incomplete|HTTP', str(exc)):
                raise
            return 200, local_interpretation(plan, fallback=str(exc))
        if result['status'] == 'unavailable' and 'conversation' not in plan:
            return 200, local_interpretation(plan, fallback=result.get('message'))
        return (503 if result['status'] == 'unavailable' else 200), result
    if path == '/api/venue-options':
        return 200, compare(body.get('plan', {}), body.get('options', []))
    if path == '/api/import':
        try:
            return 200, import_document(owner, body.get('key', ''))
        except DocumentError as exc:
            return exc.status, {'error': str(exc)}
    if path == '/api/import-jobs':
        return import_job(owner, body)
    return 404, {'error': 'Not found.'}
