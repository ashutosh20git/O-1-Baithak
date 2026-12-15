"""Core operations shared by the local HTTP adapter and Lambda."""
import os
import re
from baithak.storage import Storage
from baithak.limits import MAX_DOCUMENT_BYTES
from baithak.ingestion import extract
from solver import solve
from social import score
from neighbors import audit
from baithak.ai import interpret
from venue_options import compare

def dispatch(path, body, *, owner=None):
    if path == '/api/solve':
        return 200, solve(body, seconds=20)
    if path == '/api/social':
        return 200, score(body)
    if path == '/api/neighbor-audit':
        return 200, audit(body)
    if path == '/api/interpret':
        if body.get('action') == 'config':
            model = os.getenv('GEMINI_MODEL_ID') or os.getenv('BEDROCK_MODEL_ID')
            return 200, {'provider': 'gemini' if os.getenv('GEMINI_MODEL_ID') else 'bedrock',
                         'models': [model] if model else []}
        result = interpret(body)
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
        return 200, extract(data, key)
    return 404, {'error': 'Not found.'}
