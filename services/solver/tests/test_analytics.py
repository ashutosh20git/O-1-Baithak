"""Conflict explanations, verified alternatives, drama, satisfaction, accessibility and spare heaters."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from solver import solve  # noqa: E402
from baithak import analytics  # noqa: E402


def small(rules=(), guests=6, tables=2, chairs=4, **extra):
    return {'guests': [{'id': f'g{i}', 'name': f'Guest {i}', 'rsvp': 'confirmed'} for i in range(guests)],
            'tables': [{'id': f't{t}', 'name': f'Table {t}', 'xMetres': 3 + 6 * t, 'yMetres': 3,
                        'chairs': [{'id': f't{t}c{c}'} for c in range(chairs)]} for t in range(tables)],
            'rules': list(rules), 'amenities': [], **extra}


def test_a_failed_seating_names_the_smallest_conflict_and_verified_fixes():
    rules = [{'id': 'a', 'type': 'fixed_table', 'guests': ['g0'], 'tableId': 't0', 'text': 'Guest 0 at Table 0'},
             {'id': 'b', 'type': 'fixed_table', 'guests': ['g1'], 'tableId': 't0', 'text': 'Guest 1 at Table 0'},
             {'id': 'c', 'type': 'apart', 'guests': ['g0', 'g1'], 'text': 'Guest 0 apart from Guest 1'},
             {'id': 'd', 'type': 'together', 'guests': ['g2', 'g3'], 'text': 'Guest 2 with Guest 3'}]
    result = solve(small(rules))
    assert result['status'] == 'infeasible'
    explanation = result['explanation']
    assert {x['id'] for x in explanation['conflict']} == {'a', 'b', 'c'}  # the unrelated rule is left out
    assert explanation['minimal'] is True
    assert {x['id'] for x in explanation['alternatives']} == {'a', 'b', 'c'}
    assert 'cannot all hold' in result['messages'][-1] and 'Any one of these changes' in result['messages'][-1]
    # Every alternative really works.
    for alt in explanation['alternatives']:
        relaxed = small([dict(r, mandatory=False) if r['id'] == alt['id'] else r for r in rules])
        assert solve(relaxed)['status'] in ('feasible', 'optimal')


def test_pins_and_warmth_can_be_part_of_a_conflict():
    plan = small([{'id': 'f', 'type': 'fixed_table', 'guests': ['g0'], 'tableId': 't1'}])
    plan['guests'][0]['pin'] = 't0c0'
    plan['guests'][1]['warmRequired'] = True
    plan['tables'][0]['chairs'][1]['warm'] = True
    plan['guests'][1]['pin'] = 't0c2'
    explanation = analytics.explain(plan)
    assert {x['id'] for x in explanation['conflict']} in ({'f', 'pin:g0'}, {'pin:g1', 'warm:g1'})
    both = solve(plan)['explanation']
    assert both['conflict']


def test_when_chairs_run_out_the_explanation_says_so_plainly():
    explanation = analytics.explain(small(guests=9))
    assert explanation['conflict'] == [] and 'Add chairs' in explanation['message']


def test_drama_rises_as_people_kept_apart_sit_closer():
    plan = small([{'type': 'apart', 'guests': ['g0', 'g1'], 'mandatory': False}],
                 neighborPreferences=[{'guestId': 'g2', 'neighborGuestId': 'g3', 'value': -1}])
    beside = {'g0': 't0c0', 'g1': 't0c1', 'g2': 't1c0', 'g3': 't1c1', 'g4': 't0c2', 'g5': 't1c2'}
    apart = {'g0': 't0c0', 'g1': 't1c0', 'g2': 't1c1', 'g3': 't0c1', 'g4': 't0c2', 'g5': 't1c2'}
    hot, calm = analytics.drama(plan, beside), analytics.drama(plan, apart)
    assert hot['score'] == 100 and hot['level'] == 'tense' and hot['pairCount'] == 2
    assert calm['score'] < hot['score'] and calm['level'] != 'tense'
    assert analytics.drama(small(), beside)['status'] == 'insufficient_evidence'


def test_satisfaction_uses_only_each_guest_s_own_evidence():
    seating = {f'g{i}': f't{i // 4}c{i % 4}' for i in range(6)}
    assert analytics.satisfaction(small(), seating)['status'] == 'insufficient_evidence'
    plan = small([{'type': 'together', 'guests': ['g0', 'g5'], 'mandatory': False}],
                 neighborPreferences=[{'guestId': 'g1', 'neighborGuestId': 'g2', 'value': 2}])
    result = analytics.satisfaction(plan, seating)
    assert result['guests'] == {'g0': 0.0, 'g5': 0.0, 'g1': 1.0}
    assert result['withEvidence'] == 3 and result['score'] == 33 and result['leastServed'][:2] == ['g0', 'g5']


def test_accessibility_counts_every_chair_need():
    plan = small()
    plan['guests'][0].update(wheelchair=True)
    plan['guests'][1].update(warmRequired=True)
    plan['tables'][0]['chairs'][0].update(wheelchair=True)
    seating = {f'g{i}': f't{i // 4}c{i % 4}' for i in range(6)}
    report = analytics.accessibility(plan, seating)
    assert report['needs']['wheelchair'] == {'met': 1, 'total': 1, 'unmet': []}
    assert report['needs']['warmth'] == {'met': 0, 'total': 1, 'unmet': ['g1']}
    assert report['fulfilment'] == .5


def test_spare_heaters_are_placed_where_warm_chairs_are_missing_and_verified():
    plan = small(guests=6)
    for g in plan['guests'][:3]:
        g['warmRequired'] = True
    assert solve(plan)['status'] == 'infeasible'
    proposal = analytics.heaters(plan, spares=2)
    assert proposal['stillShort'] == 0 and len(proposal['proposed']) == 1 and proposal['verified'] == 'feasible'
    plan['amenities'] = [{**h, 'id': 'h1'} for h in proposal['proposed']]
    assert solve(plan)['status'] in ('feasible', 'optimal')
    none = analytics.heaters(small(guests=6) | {'guests': plan['guests']}, spares=0)
    assert none['proposed'] == [] and none['stillShort'] == 3


def test_a_warmth_shortage_comes_with_a_spare_heater_proposal():
    plan = small(guests=6, venue={'widthMetres': 20, 'heightMetres': 8, 'spareHeaters': 2})
    for g in plan['guests'][:3]:
        g['warmRequired'] = True
    result = solve(plan)
    assert result['status'] == 'infeasible'
    assert result['heaterProposal']['verified'] == 'feasible' and result['heaterProposal']['stillShort'] == 0


def test_the_social_route_reports_drama_satisfaction_and_accessibility():
    sys.path.insert(0, str(ROOT))
    from service import dispatch
    plan = small([{'type': 'apart', 'guests': ['g0', 'g1'], 'mandatory': False}])
    plan['approved'] = {f'g{i}': f't{i // 4}c{i % 4}' for i in range(6)}
    status, body = dispatch('/api/social', plan)
    assert status == 200 and body['drama']['score'] == 100
    assert body['satisfaction']['guests']['g0'] == 0.0 and body['accessibility']['status'] == 'insufficient_evidence'
