import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from baithak.guest_graph import answer, build_graph, retrieve


@pytest.fixture()
def graph():
    guests = [
        dict(name='Riya Shah', family='Shah', rsvp='confirmed', sourceRow=2, sourcePage=1,
             wheelchair=True, email='private', meal='private'),
        dict(name='Nila', family='SHAH', rsvp='pending', sourceRow=3, sourcePage=1),
        dict(name='Riya Rao', family='Rao', rsvp='declined', sourceRow=2, sourcePage=2),
        dict(name='योगेश', family='Rao', rsvp='confirmed', warmRequired=True, sourceRow=3, sourcePage=2)
    ]
    stored = json.dumps(build_graph(guests))
    assert 'private' not in stored
    return json.loads(stored)


def test_document_preserves_guest_identities_across_pages(graph):
    assert graph['families'] == [{'name': 'Shah', 'members': [0, 1]}, {'name': 'Rao', 'members': [2, 3]}]
    assert graph['guests'][2]['family'] == 1
    assert graph['rsvp']['confirmed'] == [0, 3]
    assert graph['needs'] == {'wheelchair': [0], 'warmRequired': [3], 'highchair': []}
    result = answer(graph, 'Summarize my guest list', [])
    assert result['status'] == 'answer'
    assert '4 guests' in result['message']
    assert '2 confirmed, 1 pending, 1 declined' in result['message']
    assert result['sources'][2] == {'ref': '@3', 'page': 2, 'row': 2}


def test_graph_traversal_and_contextual_followup(graph):
    question = "Who is in Nila’s family?"
    result = answer(graph, question, [])
    assert 'Nila' in result['message'] and 'Riya Shah' in result['message']
    history = [{'role': 'user', 'text': question}, {'role': 'assistant', 'text': result['message']}]
    assert [g['ref'] for g in retrieve(graph, 'Seat them together', history)] == ['@1', '@2']
    assert answer(graph, 'Which of them are pending?', history)['sources'] == [
        {'ref': '@2', 'page': 1, 'row': 3}]
    assert [g['ref'] for g in retrieve(graph, 'Seat the Rao family together', [])] == ['@3', '@4']
    assert [g['rsvp'] for g in retrieve(graph, 'Seat योगेश with @2', [])] == ['pending', 'confirmed']


@pytest.mark.parametrize('question,ref', [
    ('Who needs a wheelchair?', '@1'),
    ('Who is pending?', '@2'),
    ('Which guests have declined?', '@3'),
    ('Who in the Rao family is confirmed?', '@4'),
    ('Who needs warmth?', '@4'),
    ('Who in the Shah family needs a wheelchair?', '@1'),
])
def test_question_filters_are_grounded(graph, question, ref):
    result = answer(graph, question, [])
    assert [s['ref'] for s in result['sources']] == [ref]
    assert ref in result['message']


def test_disambiguation_and_exact_match_precedence(graph):
    reply = answer(graph, 'Is Riya confirmed?', [])
    assert 'Which guest' in reply['message'] and '@1' in reply['message'] and '@3' in reply['message']
    assert 'declined' in answer(graph, 'What is the RSVP for Riya Rao?', [])['message']
    assert 'confirmed' in answer(graph, 'Is @1 attending?', [])['message']
    assert not answer(graph, 'Is Priya confirmed?', [])['sources']
    assert [g['ref'] for g in retrieve(graph, 'Seat Riya Shah near a heater', [])] == ['@1']
    duplicates = build_graph([{'name': 'Kiran'}, {'name': 'Kiran'}])
    assert len(retrieve(duplicates, 'Seat Kiran near a heater', [])) == 2
    assert answer(duplicates, 'Who is @2?', [])['sources'] == [{'ref': '@2', 'row': 2}]


@pytest.mark.parametrize('text', [
    'Who wrote Romeo and Juliet?', 'How much is 2+2?', 'Can you seat Nila and Riya apart?',
    'Include pending', 'Do not include pending guests', 'How many tables do my guests need?',
    'Seat Riya by a heater', 'Show me the map', '8 per table'
])
def test_unrelated_and_non_roster_turns_do_not_get_roster_answers(graph, text):
    assert answer(graph, text, []) is None


def test_full_capacity_and_bounded_context():
    graph = build_graph([dict(name=f'Guest {i}', family='Party', warmRequired=True) for i in range(5000)])
    assert [g['ref'] for g in retrieve(graph, 'Seat Guest 4999 at table 4', [])] == ['@5000']
    result = answer(graph, 'Who is pending?', [])
    assert '5000 guests' in result['message'] and len(result['sources']) == 8
    assert retrieve(graph, 'No heaters', []) == []
    assert retrieve(graph, 'Include pending guests', []) == []
    with pytest.raises(ValueError, match='smaller group'):
        retrieve(graph, 'Seat the Party family together', [])
