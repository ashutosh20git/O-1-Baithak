"""Care facts: locks, heaters and draughts, highchairs, guardians, age rules and VIP wishes."""
import json
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from solver import solve  # noqa: E402
from baithak.care import adjacent, chair_positions, prepare  # noqa: E402


def room(n_tables=3, chairs=4, **table):
    tables = [{'id': f't{i}', 'name': f'Table {i}', 'shape': 'round', 'xMetres': 3 + 5 * i, 'yMetres': 4, 'precedence': i + 1,
               'chairs': [{'id': f't{i}c{k}', 'label': str(k + 1)} for k in range(chairs)], **table} for i in range(n_tables)]
    return {'venue': {'widthMetres': 20, 'heightMetres': 10}, 'tables': tables, 'amenities': [], 'rules': [], 'guests': []}


def people(plan, n, **fields):
    start = len(plan['guests'])
    for i in range(start, start + n):
        plan['guests'].append({'id': f'g{i}', 'name': f'Guest {i}', 'rsvp': 'confirmed', **fields})
    return [f'g{i}' for i in range(start, start + n)]


def table_of(result, chair):
    return chair.split('c')[0]


def test_a_locked_table_keeps_its_people_and_takes_nobody_new():
    plan = room()
    ids = people(plan, 6)
    plan['assignments'] = {ids[0]: 't0c0', ids[1]: 't0c1'}
    plan['tables'][0]['locked'] = True
    plan['rules'] = [{'type': 'together', 'guests': [ids[2], ids[3], ids[4], ids[5]]}]
    result = solve(plan, full=True)
    a = result['assignments']
    assert a[ids[0]] == 't0c0' and a[ids[1]] == 't0c1'
    assert all(table_of(result, a[g]) != 't0' for g in ids[2:])
    assert result['care']['lockedTables'] == [{'tableId': 't0', 'keeps': [ids[0], ids[1]]}]
    # Four guests who must sit together fit only at a full free table; lock one of the two free ones too.
    plan['tables'][1]['locked'] = True
    plan['tables'][2]['chairs'] = plan['tables'][2]['chairs'][:3]
    assert solve(plan, full=True)['status'] == 'infeasible'


def test_heaters_warm_nearby_chairs_and_a_failed_heater_does_not():
    plan = room()
    plan['amenities'] = [{'id': 'h', 'type': 'heater', 'xMetres': 3, 'yMetres': 4, 'radiusMetres': 2}]
    warm = people(plan, 2, warmRequired=True)
    people(plan, 6)
    result = solve(plan)
    assert result['status'] in ('feasible', 'optimal')
    assert all(result['assignments'][g].startswith('t0') for g in warm)
    assert result['care']['warmChairs'] == 4
    plan['amenities'][0]['working'] = False
    failed = solve(plan)
    assert failed['status'] == 'infeasible' and 'warm chairs' in failed['messages'][0]
    # A planner's explicit "not warm" overrides coverage.
    plan['amenities'][0]['working'] = True
    for c in plan['tables'][0]['chairs']:
        c['warm'] = False
    assert solve(plan)['status'] == 'infeasible'


def test_infants_never_sit_in_a_draught():
    plan = room()
    plan['amenities'] = [{'id': 'z', 'type': 'draughty_zone', 'xMetres': 3, 'yMetres': 4, 'widthMetres': 4, 'heightMetres': 4}]
    babies = people(plan, 2, type='infant', family='Rao')
    people(plan, 2, family='Rao')
    result = solve(plan)
    assert result['care']['draughtyChairs'] == 4
    assert all(not result['assignments'][b].startswith('t0') for b in babies)


def test_highchair_spaces_are_needed_once_declared():
    plan = room(highchairSpaces=1)
    babies = people(plan, 2, type='infant', highchair=True)
    people(plan, 2)
    result = solve(plan)
    seated = {result['assignments'][b] for b in babies}
    assert seated <= {'t0c0', 't1c0', 't2c0'}
    plan['tables'] = plan['tables'][:1]
    short = solve(plan)
    assert short['status'] == 'infeasible' and 'highchair' in short['messages'][0]
    # Plans that never declare spaces keep working as before.
    legacy = room()
    people(legacy, 2, type='infant', highchair=True)
    assert solve(legacy)['status'] in ('feasible', 'optimal')


def test_children_sit_beside_a_guardian():
    plan = room(n_tables=2, chairs=6)
    parent, other = people(plan, 2, family='Iyer')
    plan['guests'][0]['relation'] = 'Mother'
    strangers = people(plan, 6)
    kid = people(plan, 1, type='child', family='Iyer')[0]
    plan['rules'] = [{'type': 'apart', 'guests': [parent, other]}]
    result = solve(plan)
    a = result['assignments']
    tables = {t['id']: t for t in plan['tables']}
    assert a[kid][:2] == a[parent][:2] and adjacent(tables[a[kid][:2]], a[kid], a[parent])
    assert result['care']['inferredGuardians'] == [{'child': kid, 'guardian': parent}]
    assert result['care']['besideGuardian'] == 1
    # A named guardian wins over the family default.
    plan['guests'][-1]['guardian'] = other
    assert solve(plan)['assignments'][kid][:2] == solve(plan)['assignments'][other][:2]


def test_rules_can_select_guests_by_age():
    plan = room()
    plan['amenities'] = [{'id': 'bar', 'type': 'bar', 'xMetres': 3, 'yMetres': 4}]
    kids = people(plan, 2, age=8, family='Shah')
    people(plan, 2, age=40, family='Shah')
    people(plan, 2, age=70)
    plan['rules'] = [{'id': 'r', 'type': 'proximity', 'guests': [], 'who': {'ageBelow': 13}, 'amenityId': 'bar',
                      'direction': 'far', 'distanceMetres': 4}]
    result = solve(plan)
    assert result['care']['ageRules'] == [{'rule': 'r', 'guests': 2}]
    assert all(not result['assignments'][k].startswith('t0') for k in kids)


def test_vip_wishes_become_preferences_not_requirements():
    def plan_with(vip):
        plan = room(n_tables=4)
        plan['amenities'] = [{'id': 'stage', 'type': 'stage', 'xMetres': 18, 'yMetres': 4}]
        family = people(plan, 4, family='Rao')
        plan['rules'] = [{'type': 'fixed_table', 'guests': family[:2], 'tableId': 't0'}]
        people(plan, 6)
        return plan, people(plan, 1, **({'vip': True} if vip else {}))[0]
    plain, guest = plan_with(False)
    assert not solve(plain)['assignments'][guest].startswith('t0')  # this case depends on the VIP flag
    plan, vip = plan_with(True)
    assert solve(plan)['assignments'][vip].startswith('t0')
    near = people(plan, 1, vip=True, prefers={'amenityId': 'stage', 'direction': 'near', 'distanceMetres': 3})[0]
    result = solve(plan)
    assert result['assignments'][near].startswith('t3')
    assert result['care']['vip'] == sorted([vip, near])
    # Wishes never block a valid seating: fill the front table with a required group.
    plan['rules'] = [{'type': 'fixed_table', 'guests': [f'g{i}' for i in range(4, 8)], 'tableId': 't0'}]
    assert solve(plan)['status'] in ('feasible', 'optimal')


def test_chair_positions_match_the_floor_plan(tmp_path):
    plan = room(n_tables=3, chairs=7)
    plan['tables'][1].update(shape='rectangle', rotation=30)
    plan['tables'][2].update(shape='row', xMetres=None, yMetres=None)
    mine = chair_positions(plan)
    script = tmp_path / 'p.mjs'
    model = (ROOT.parents[1] / 'apps' / 'web' / 'components' / 'venue-model.mjs').as_uri()
    script.write_text(f"import {{venueModel}} from '{model}';\n"
                      f"const plan={json.dumps(dict(plan, guests=[]))};\n"
                      "const m=venueModel(plan);const out={};for(const t of m.tables)for(const c of t.chairs)out[c.id]=[c.x,c.y];"
                      "console.log(JSON.stringify(out));")
    theirs = json.loads(subprocess.run(['node', str(script)], capture_output=True, text=True, check=True).stdout)
    assert theirs.keys() == mine.keys()
    for cid, (x, y) in theirs.items():
        assert abs(mine[cid][0] - x) < 1e-9 and abs(mine[cid][1] - y) < 1e-9, cid
