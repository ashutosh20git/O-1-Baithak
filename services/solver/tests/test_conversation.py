import json
import sys
from pathlib import Path
from unittest.mock import Mock
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from baithak import ai, ai_jobs, conversation


def test_chat_context_and_minimal_roster(monkeypatch):
    plan = dict(requirements='Back row', guests=[dict(id='internal', name='Gita',
                family='Sen', meal='private', email='private')],
                conversation={'state': {'count': 400, 'size': 10},
                              'history': [{'role': 'assistant', 'text': 'Where are the fans?'}]},
                interpretationProvider='gemini')

    def model(name, payload, system):
        assert system == conversation.SYSTEM
        assert 'internal' not in payload and 'private' not in payload
        data = json.loads(payload)
        assert data['state']['count'] == 400
        assert data['roster'][0] == {'name':'Gita', 'family':'Sen', 'ref':'@1'}
        assert data['history'][0]['text'] == 'Where are the fans?'
        return '{"fans":["back"]}'

    monkeypatch.setattr(ai, '_gemini', model)
    assert ai.interpret(plan, gemini_model='test')['changes'] == {'fans':['back']}


@pytest.mark.parametrize('result', ['[]', '{"size":true}', '{"count":"400"}',
                                   '{"heaters":["mystery"]}', '{"run":"action"}'])
def test_reject_invalid_model_output(result):
    with pytest.raises(ValueError):
        conversation.changes(result)


def test_api_keeps_chat_across_async_boundary(monkeypatch):
    monkeypatch.setattr(ai_jobs, 'routing', lambda: {'provider':'gemini','models':['gemini-test']})
    queue = Mock(return_value='queued')
    monkeypatch.setattr(ai_jobs, 'enqueue', queue)
    context = {'state':{'count':54}, 'history':[]}
    data = dict(interpretationProvider='gemini',requirements='nine per table',guests=[],tables=[],conversation=context)
    event = {'requestContext':{'authorizer':{'jwt':{'claims':{'sub':'owner'}}}},'body':json.dumps(data)}
    assert ai_jobs.handler(event,None) == 'queued'
    assert queue.call_args.args[1]['plan']['conversation'] == context
    assert queue.call_args.args[0] == 'owner'

