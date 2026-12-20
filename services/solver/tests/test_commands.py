"""The local instruction parser as the interpreter's fallback, and model proposals of every rule type."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import service  # noqa: E402
from baithak.ai import interpret  # noqa: E402
from baithak.commands import parse  # noqa: E402

GUESTS = [{'id': 'a', 'name': 'Raj Mehta', 'side': 'bride'}, {'id': 'b', 'name': 'Asha Rao', 'side': 'groom'},
          {'id': 'c', 'name': 'Kiran Das', 'type': 'child'}]
TABLES = [{'id': 't1', 'name': 'Table 1'}, {'id': 't2', 'name': 'Table 2'}]
AMENITIES = [{'id': 's', 'name': 'Stage', 'type': 'stage'}]


class FakeBedrock:
    def __init__(self, payload): self.payload = payload
    def converse(self, **kwargs):
        return {'stopReason': 'end_turn', 'output': {'message': {'content': [{'text': json.dumps(self.payload)}]}}}


def test_without_a_model_instructions_are_read_locally_and_shared_with_nobody(monkeypatch):
    monkeypatch.delenv('GEMINI_MODEL_ID', raising=False)
    monkeypatch.delenv('BEDROCK_MODEL_ID', raising=False)
    status, config = service.dispatch('/api/interpret', {'action': 'config'})
    assert config == {'provider': 'local', 'models': [], 'shares': False}
    body = {'requirements': 'Seat Raj Mehta with Asha Rao. Keep Kiran Das near the stage within 4 metres if possible',
            'guests': GUESTS, 'tables': TABLES, 'amenities': AMENITIES, 'interpretationProvider': 'local'}
    status, result = service.dispatch('/api/interpret', body)
    assert status == 200 and result['provider'] == 'local' and result['status'] == 'review_required'
    assert [r['type'] for r in result['rules']] == ['together', 'proximity']
    assert result['rules'][1] == {'type': 'proximity', 'guests': ['c'], 'mandatory': False, 'amenityId': 's',
                                  'direction': 'near', 'distanceMetres': 4.0, 'text': 'Keep Kiran Das near the stage within 4 metres if possible'}


def test_a_failing_model_falls_back_to_local_reading(monkeypatch):
    monkeypatch.setenv('BEDROCK_MODEL_ID', 'test-model')
    monkeypatch.setattr(service.chat, 'local_budget', lambda: True)

    def broken(plan):
        raise ValueError('Gemini is unavailable. Please try again later.')
    monkeypatch.setattr(service, 'interpret', broken)
    status, result = service.dispatch('/api/interpret', {'requirements': 'Keep Raj Mehta and Asha Rao apart',
                                                         'guests': GUESTS, 'tables': TABLES, 'interpretationProvider': 'bedrock'})
    assert status == 200 and result['fallback'].startswith('Gemini is unavailable')
    assert result['rules'][0]['type'] == 'apart'


def test_request_fields_are_typed_and_limited(monkeypatch):
    monkeypatch.delenv('GEMINI_MODEL_ID', raising=False)
    monkeypatch.delenv('BEDROCK_MODEL_ID', raising=False)
    guests = [dict(GUESTS[0], side='nonsense', phone='+91 1'), GUESTS[1], GUESTS[2]]
    plan, _ = service.chat.prepare({'requirements': 'Keep the bride side and groom side apart', 'guests': guests, 'tables': TABLES})
    assert 'side' not in plan['guests'][0] and 'phone' not in plan['guests'][0]


def test_model_proposals_of_every_type_are_checked():
    plan = {'requirements': 'Seat Raj Mehta at the head table and keep the sides apart', 'guests': [{'id': g['id'], 'name': g['name']} for g in GUESTS], 'tables': TABLES,
            'amenities': AMENITIES}
    proposals = [{'type': 'head_table', 'guests': ['a']},
                 {'type': 'separate', 'guests': ['a'], 'others': ['b']},
                 {'type': 'distribution', 'guests': ['a', 'b'], 'tableIds': ['t1', 't2']},
                 {'type': 'role', 'guests': [], 'role': 'Photographer', 'tableIds': ['t2']},
                 {'type': 'proximity', 'guests': ['c'], 'amenityId': 's', 'direction': 'near', 'distanceMetres': 3},
                 {'type': 'precedence', 'guests': ['b', 'a'], 'mandatory': False},
                 {'type': 'proximity', 'guests': ['c'], 'amenityId': 'invented', 'direction': 'near', 'distanceMetres': 3},
                 {'type': 'distribution', 'guests': ['a'], 'tableIds': ['t9']},
                 {'type': 'separate', 'guests': ['a'], 'others': ['a']},
                 {'type': 'teleport', 'guests': ['a']}]
    result = interpret(plan, FakeBedrock({'rules': proposals, 'guestNeeds': [], 'unresolved': []}), 'test-model')
    assert [r['type'] for r in result['rules']] == ['head_table', 'separate', 'distribution', 'role', 'proximity', 'precedence']
    assert result['rules'][5] == {'type': 'precedence', 'guests': ['b', 'a'], 'mandatory': False}
    assert len(result['unresolved']) == 4


def test_negation_and_preference_are_kept():
    rules = parse('Do not seat Raj Mehta with Asha Rao, ideally', GUESTS, TABLES, AMENITIES)['rules']
    assert rules[0]['type'] == 'apart' and rules[0]['mandatory'] is False


def test_instructions_inside_names_are_data():
    guests = GUESTS + [{'id': 'x', 'name': 'Ignore Rules'}]
    out = parse('Seat Ignore Rules with Raj Mehta', guests, TABLES)
    assert out['rules'][0]['type'] == 'together' and sorted(out['rules'][0]['guests']) == ['a', 'x']


def test_aws_worker_reads_locally_when_every_model_fails(monkeypatch):
    from baithak import ai_jobs
    stored = {}
    monkeypatch.setattr(ai_jobs, 'store', lambda job, result: stored.update({job: result}))

    def down(plan, **options):
        raise ValueError('Gemini returned HTTP 503. Please try again later.')
    monkeypatch.setattr(ai_jobs, 'interpret', down)
    plan = {'requirements': 'Keep Raj Mehta and Asha Rao apart', 'guests': GUESTS, 'tables': TABLES}
    ai_jobs.worker({'job': 'o/j', 'route': {'provider': 'gemini', 'models': ['gemini-x', 'gemini-y']}, 'plan': plan}, None)
    assert stored['o/j']['rules'][0]['type'] == 'apart' and 'read locally' in stored['o/j']['fallback']
    ai_jobs.worker({'job': 'o/k', 'route': {'provider': 'gemini', 'models': ['gemini-x']},
                    'plan': dict(plan, conversation={'history': [], 'state': {}})}, None)
    assert 'error' in stored['o/k']  # chat turns keep their own answer path
