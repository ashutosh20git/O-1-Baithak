import json
import sys
from pathlib import Path
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from baithak import ai_jobs


def test_fallback_and_owner(monkeypatch):
    db = Mock()
    monkeypatch.setenv('JOBS', 'test')
    monkeypatch.setattr(ai_jobs.boto3, 'client', lambda name: db)
    call = Mock(side_effect=[ValueError('timeout'), {'status':'review_required'}])
    monkeypatch.setattr(ai_jobs, 'interpret', call)
    route = {'provider':'gemini', 'models':['gemini-4-hydrogen','gemini-3.5-flash-lite']}
    job = 'a' * 32
    ai_jobs.worker({'route':route, 'job':'owner/' + job, 'plan':{}}, None)
    assert [c.kwargs['gemini_model'] for c in call.call_args_list] == route['models']
    item = db.put_item.call_args.kwargs['Item']
    assert item['job']['S'] == 'owner/' + job
    result = json.loads(item['result']['S'])
    assert result['fallbackUsed'] and result['model'] == route['models'][1]
    db.get_item.return_value = {}
    event = {'requestContext':{'authorizer':{'jwt':{'claims':{'sub':'other'}}}},
             'body':json.dumps({'action':'poll', 'job':job})}
    assert ai_jobs.handler(event, None)['statusCode'] == 202
    assert db.get_item.call_args.kwargs['Key']['job']['S'] == 'other/' + job


def test_consent(monkeypatch):
    monkeypatch.setattr(ai_jobs, 'routing', lambda: {'provider':'gemini','models':['gemini-4-hydrogen']})
    assert ai_jobs.handler({}, None)['statusCode'] == 401
    event = {'requestContext':{'authorizer':{'jwt':{'claims':{'sub':'owner'}}}},
             'body':json.dumps({'interpretationProvider':'bedrock'})}
    assert ai_jobs.handler(event, None)['statusCode'] == 409
    event['body'] = json.dumps({'action':'transcribe', 'interpretationProvider':'gemini', 'audio':'test'})
    assert ai_jobs.handler(event, None)['statusCode'] == 400
