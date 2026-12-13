"""Step Functions worker: workflow payloads contain S3 references, not guest data."""
import json
import os
import re
import uuid
from baithak.storage import Storage
from solver import solve

def handler(event, context):
    key = event.get('planKey', '')
    if not re.fullmatch(r'plans/[a-zA-Z0-9_-]+/[a-zA-Z0-9_-]+\.json', key):
        raise ValueError('Invalid plan reference.')
    storage = Storage(os.environ['S3_BUCKET'])
    raw = storage.read(key, 2 * 1024 * 1024 + 1)
    if len(raw) > 2 * 1024 * 1024: raise ValueError('Plan exceeds the workflow input limit.')
    result = solve(json.loads(raw), seconds=20)
    result_key = 'proposals/' + uuid.uuid4().hex + '.json'
    storage.write_json(result_key, json.dumps(result).encode())
    return {'status': result['status'], 'resultKey': result_key}
