import json
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from baithak.ai import interpret
import pytest

def test_gemini_opt_in_and_validation(monkeypatch):
    monkeypatch.setenv('GEMINI_MODEL_ID', 'gemini-3.5-flash-lite')
    plan = {'requirements': 'Separate A and B', 'guests': [
        {'id':'a','name':'A','email':'private@example.invalid'}, {'id':'b','name':'B'}]}
    def fake(model, payload):
        assert model == 'gemini-3.5-flash-lite'
        assert 'private@example.invalid' not in payload
        return json.dumps({'rules':[{'type':'apart','guests':['a','b']},
            {'type':'apart','guests':['a','unknown']}], 'guestNeeds':[], 'unresolved':[]})
    monkeypatch.setattr('baithak.ai._gemini', fake)
    with pytest.raises(ValueError, match='Confirm sharing'):
        interpret(plan)
    result = interpret({**plan, 'interpretationProvider':'gemini'})
    assert result['status'] == 'review_required'
    assert result['rules'] == [{'type':'apart','guests':['a','b']}]
    assert result['unresolved']

class FakeBedrock:
    def __init__(self, payload): self.payload = payload
    def converse(self, **kwargs):
        assert kwargs['inferenceConfig']['maxTokens'] == 2048
        return {'stopReason':'end_turn', 'output':{'message':{'content':[{'text':json.dumps(self.payload)}]}}}

def test_ai_suggestions_require_review_and_reject_unknown_ids():
    plan = {'requirements':'Separate Raj and Amit', 'guests':[{'id':'a','name':'Raj'}, {'id':'b','name':'Amit'}], 'tables':[]}
    payload = {'rules':[{'type':'apart','guests':['a','b']}, {'type':'apart','guests':['a','fake']}], 'guestNeeds':[], 'unresolved':[]}
    result = interpret(plan, FakeBedrock(payload), 'test-model')
    assert result['status'] == 'review_required'
    assert result['rules'] == [{'type':'apart','guests':['a','b']}]
    assert len(result['unresolved']) == 1

def test_ambiguous_first_name_never_silently_resolves():
    plan = {'requirements':'Separate Raj and Amit', 'guests':[{'id':'a','name':'Raj Mehta'}, {'id':'b','name':'Raj Sharma'}, {'id':'c','name':'Amit'}], 'tables':[]}
    result = interpret(plan, FakeBedrock({'rules':[{'type':'apart','guests':['a','c']}], 'guestNeeds':[], 'unresolved':[]}), 'test-model')
    assert result['rules'] == []
    assert any('Clarify which raj' in message for message in result['unresolved'])
