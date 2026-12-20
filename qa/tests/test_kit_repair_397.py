"""The kit's own repair-397 fixture (qa/fixtures/kit/repair-397.json), run as a separate controlled input.

Guests come from importing the kit's structured PDF through the product. The fixture's `expected` and
`proof` fields are removed before anything reaches the solver; they are only compared afterwards.
Every returned plan is also checked by qa/checker.py, which shares no code with the solver.
"""
import copy
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services' / 'solver'))
sys.path.insert(0, str(ROOT / 'qa'))
from checker import moves, violations  # noqa: E402
from solver import solve  # noqa: E402
from baithak.ingestion import extract  # noqa: E402

KIT = ROOT / 'qa' / 'fixtures' / 'kit'
FIXTURE = json.loads((KIT / 'repair-397.json').read_text())
EXPECTED = FIXTURE['expected']
INPUT = {k: v for k, v in FIXTURE.items() if k not in ('expected', 'proof')}  # the solver never sees the answer


def plan_from(fixture, late_confirmed):
    guests = extract((KIT / 'Baithak_Guest_List.pdf').read_bytes(), 'Baithak_Guest_List.pdf')['guests']
    for g in guests:
        g['id'] = g['externalId']
        if g['id'] in fixture['late_confirmation']:
            g['rsvp'] = 'confirmed' if late_confirmed else 'pending'
        if g['id'] in fixture['pinned']:
            g['pin'] = fixture['pinned'][g['id']]
    by = {g['id']: g for g in guests}
    by['G400']['guardian'] = 'G399'  # "G399 accompanies G400"
    warm, wheel, high = (set(fixture[k]) for k in ('warm', 'wheelchair_compatible', 'highchair_compatible'))
    tables = [{'id': f'T{t}', 'name': f'Table {t}', 'shape': fixture['layout'], 'xMetres': 3 + ((t - 1) % 8) * 4,
               'yMetres': 3 + ((t - 1) // 8) * 4,
               'chairs': [{'id': c, 'label': c.split('-')[1], 'warm': c in warm, 'wheelchair': c in wheel,
                           'highchair': c in high}
                          for c in (f'T{t}-C{n}' for n in range(1, fixture['places_per_table'] + 1))]}
               for t in range(1, fixture['table_count'] + 1)]
    rules = [{'id': 'apart', 'type': 'separate', 'guests': ['G006'], 'others': ['G206'], 'mandatory': True}]
    if late_confirmed:
        rules.append({'id': 'sharma', 'type': 'together', 'guests': list(fixture['late_confirmation']), 'mandatory': True})
    return {'guests': guests, 'tables': tables, 'rules': rules, 'amenities': []}


def checked(plan, result):
    assert result['status'] in ('optimal', 'feasible'), result.get('messages')
    assert violations(plan, result['assignments']) == []
    return result['assignments']


def test_the_initial_397_plan_solves_from_scratch_without_the_answer():
    plan = plan_from(INPUT, late_confirmed=False)
    seats = checked(plan, solve(plan))
    assert len(seats) == 397 and not {'G398', 'G399', 'G400'} & set(seats)
    # The fixture's own approved chart also passes the independent checker.
    assert violations(plan, INPUT['initial_approved_assignment']) == []


@pytest.fixture(scope='module')
def repair():
    plan = plan_from(INPUT, late_confirmed=True)
    plan['approved'] = copy.deepcopy(INPUT['initial_approved_assignment'])
    return plan, solve(plan)


def test_confirming_f112_moves_only_neha_to_t12_c10(repair):
    plan, result = repair
    seats = checked(plan, result)
    old = INPUT['initial_approved_assignment']
    changed = {g: seats[g] for g in old if seats[g] != old[g]}
    assert changed == EXPECTED['existing_guest_change']
    chair_table = {c['id']: t['id'] for t in plan['tables'] for c in t['chairs']}
    assert moves(old, seats, chair_table) == (EXPECTED['existing_table_moves'], EXPECTED['existing_chair_moves'])
    assert sum(seats[g] == old[g] for g in old) == EXPECTED['unchanged_continuing_guests']
    assert seats['G398'] == EXPECTED['required_new_chair']['G398']
    assert sorted(seats[g] for g in EXPECTED['remaining_new_guests']) == sorted(EXPECTED['remaining_new_chairs_any_order'])
    assert result['status'] == 'optimal'


def test_an_eighth_pin_on_neha_is_infeasible_and_removing_it_restores_the_plan(repair):
    plan, _ = repair
    pinned = copy.deepcopy(plan)
    next(g for g in pinned['guests'] if g['id'] == 'G005')['pin'] = 'T8-C1'
    assert solve(pinned)['status'] == EXPECTED['when_also_pinning_G005'].lower()
    checked(plan, solve(copy.deepcopy(plan)))
