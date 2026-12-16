"""Core operations shared by the local HTTP adapter and Lambda."""
import os
import re
from baithak.storage import Storage
from baithak.limits import MAX_DOCUMENT_BYTES
from baithak.ingestion import extract
from baithak.guest_graph import build_graph
from solver import solve
from social import score
from neighbors import audit
from baithak.ai import interpret
from baithak import chat
from baithak.profiles import profile
from venue_options import compare, replacements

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
        return 200, score(body)
    if path == '/api/neighbor-audit':
        return 200, audit(body)
    if path == '/api/interpret':
        if body.get('action') == 'graph':
            return 200, chat.read_graph(owner, body)
        model = os.getenv('GEMINI_MODEL_ID') or os.getenv('BEDROCK_MODEL_ID')
        if body.get('action') == 'config':
            return 200, {'provider': 'gemini' if os.getenv('GEMINI_MODEL_ID') else 'bedrock',
                         'models': [model] if model else []}
        plan, reply = chat.prepare(body, owner)
        if reply:
            return (422 if 'error' in reply else 200), reply
        if not model and 'conversation' in plan:
            return 200, {'status': 'answer', 'sources': [], 'message':
                         'Advanced interpretation is unavailable. Try “8 per table”, “No heaters or fans” '
                         'or “Move @1 to table 2”.'}
        if model and not chat.local_budget():
            return 429, {'error': chat.LIMIT_MESSAGE}
        result = interpret(plan)
        return (503 if result['status'] == 'unavailable' else 200), result
    if path == '/api/venue-options':
        return 200, compare(body.get('plan', {}), body.get('options', []))
    if path == '/api/import':
        key = body.get('key', '')
        if not re.fullmatch(r'documents/\d{4}/\d{2}/[0-9a-f-]{36}\.(?:xlsx|xlsm|csv|tsv|json|txt|docx|pdf|doc|xls)', key):
            return 400, {'error': 'Invalid document reference.'}
        storage = Storage(os.environ.get('S3_BUCKET', 'baithak-documents-local'))
        storage_key = key.replace('documents/', f'documents/{owner}/', 1) if owner else key
        data = storage.read(storage_key, MAX_DOCUMENT_BYTES + 1)
        if len(data) > MAX_DOCUMENT_BYTES: return 413, {'error': 'Document exceeds the import limit.'}
        result = extract(data, key)
        if result['guests'] and not result['unresolved']:
            graph = build_graph(result['guests'])
            result['graphKey'] = storage.save_graph(owner, key, data, graph)
        return 200, result
    return 404, {'error': 'Not found.'}
