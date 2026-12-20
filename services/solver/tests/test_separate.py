import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from solver import solve


def plan(rules, chairs=4):
    guests = [{'id': x, 'name': x, 'rsvp': 'confirmed'} for x in ['a1', 'a2', 'b1', 'b2']]
    tables = [{'id': t, 'name': t, 'chairs': [{'id': f'{t}{i}'} for i in range(chairs)]} for t in ('t1', 't2')]
    # Everyone starts at one table, so the rule forces a split.
    approved = {'a1': 't10', 'a2': 't11', 'b1': 't12', 'b2': 't13'}
    return {'guests': guests, 'tables': tables, 'approved': approved, 'rules': rules}


def table_of(answer, guest):
    return answer['assignments'][guest][:2]


def test_separate_keeps_two_families_at_different_tables():
    answer = solve(plan([{'type': 'separate', 'guests': ['a1', 'a2'], 'others': ['b1', 'b2']}]))
    assert answer['status'] == 'optimal', answer
    sides = {table_of(answer, g) for g in ('a1', 'a2')}, {table_of(answer, g) for g in ('b1', 'b2')}
    assert not sides[0] & sides[1]
    # Minimum movement: only one side moves.
    assert answer['tableMoves'] == 2


def test_separate_conflicts_with_together():
    rules = [{'type': 'separate', 'guests': ['a1'], 'others': ['b1']}, {'type': 'together', 'guests': ['a1', 'b1']}]
    assert solve(plan(rules))['status'] == 'infeasible'


def test_separate_rejects_overlapping_sides():
    answer = solve(plan([{'type': 'separate', 'guests': ['a1'], 'others': ['a1']}]))
    assert answer['status'] != 'optimal'


def test_a_fresh_seating_with_a_separate_rule_is_built_not_crashed():
    # Regression: the greedy seed checked "separate" against people not yet seated and raised KeyError,
    # which surfaced as "Check the plan fields and references." on a valid plan.
    p = plan([{'type': 'separate', 'guests': ['a1'], 'others': ['b1']},
              {'type': 'together', 'guests': ['a1', 'b1'], 'mandatory': False}])
    p.pop('approved')
    answer = solve(p)
    assert answer['status'] in ('feasible', 'optimal'), answer.get('messages')
    assert table_of(answer, 'a1') != table_of(answer, 'b1')
