from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from baithak.basic_edits import parse


@pytest.mark.parametrize('text, changes', [
    ('24 guests, 6 per table, no heaters or fans', dict(count=24, size=6, heaters=[], fans=[])),
    ('Please use 4 tables of 6, heaters at the front and fans in the back.',
     dict(tableCount=4, size=6, heaters=['front'], fans=['back'])),
    ('1,000 people, 100 tables and 10 chairs per table', dict(count=1000, tableCount=100, size=10)),
    ('Tables of 8, heaters at table 1, fans on table 3', dict(size=8, heaters=[1], fans=[3])),
    ('Wheelchair spaces at tables 1, 2', dict(accessible=[1, 2])),
    ('Wheelchair space at table 3', dict(accessible=[3])),
    ('1, 2', None),
    ('Include pending', dict(includePending=True)),
    ('Confirmed only', dict(includePending=False)),
    ('nine per table', None),
    ('8', None),
    ('6 tables, 4 tables', None),
    ('24 guests, 6 per table, give me the weather', None),
    ('what is 2 + 2?', None),
])
def test_only_parse_complete_edits(text, changes):
    assert parse(text, {}, [], []) == changes


@pytest.mark.parametrize('question, text, changes', [
    ('How many people should I make room for?', '24', dict(count=24)),
    ('How many people should sit at each table for 24 guests?', '8', dict(size=8)),
    ('Where are the heaters and fans?', 'none', dict(heaters=[], fans=[])),
    ('Where are the heaters?', 'front', dict(heaters=['front'])),
    ('Where are the fans?', 'Back row', dict(fans=['back'])),
    ('The list has 3 pending RSVPs. Should I include them in this preview?', 'yes', dict(includePending=True)),
    ('Where are the heaters and fans?', 'front', None),
    ('Which tables have room for 2 wheelchair users?', '1, 2', dict(accessible=[1, 2])),
    ('Which tables have room for 2 wheelchair users?', '1, 1', dict(accessible=[1, 1])),
    ('Which tables have room for 2 wheelchair users?', '1, 2 and 3+4', None),
    ('How many people should I make room for?', '8 + 4', None),
])
def test_short_reply_uses_last_planner_question(question, text, changes):
    history = [{'role': 'assistant', 'text': 'How many seats?'}, {'role': 'assistant', 'text': question}]
    assert parse(text, {}, history, []) == changes


def test_preserve_other_rules_and_guest_references_when_moving_one_person():
    roster = [{'name': 'A', 'ref': '@7'}, {'name': 'B', 'ref': '@102'}]
    together = parse('Seat A and B together', {}, [], roster)
    assert together == {'rules': [{'type': 'together', 'guests': ['@7', '@102']}]}
    state = {'rules': [*together['rules'], {'type': 'fixed_table', 'guests': ['@7', '@102'], 'table': 1}]}
    assert parse('Move A to table 2', state, [], roster) == {'rules': [
        *together['rules'], {'type': 'fixed_table', 'guests': ['@102'], 'table': 1},
        {'type': 'fixed_table', 'guests': ['@7'], 'table': 2}]}
    assert state['rules'][1]['guests'] == ['@7', '@102']
    named = {'rules': [{'type': 'together', 'guests': ['A', 'B']}]}
    assert parse('Keep B and A apart', named, [], roster) == {
        'rules': [{'type': 'apart', 'guests': ['@102', '@7']}]}


def test_duplicate_names_and_family_rsvp():
    roster = [{'name': 'Raj', 'family': 'Sen', 'ref': f'@{n}', 'rsvp': status}
              for n, status in enumerate(['confirmed', 'confirmed', 'pending', 'declined'], 1)]
    assert parse('Move Raj to table 2', {}, [], roster) is None
    assert parse('Move @2 to table 2', {}, [], roster)['rules'][0]['guests'] == ['@2']
    assert 'question' in parse('Move @4 to table 2', {}, [], roster)
    assert 'question' in parse('Move @3 to table 2', {'includePending': False}, [], roster)
    message = 'Keep the Sen family together'
    assert 'question' in parse(message, {}, [], roster)
    for include, refs in [(False, ['@1', '@2']), (True, ['@1', '@2', '@3'])]:
        assert parse(message, {'includePending': include}, [], roster)['rules'][0]['guests'] == refs
