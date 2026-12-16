from pathlib import Path
import sys
from copy import deepcopy

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from solver import solve
from social import score
from neighbors import audit
from seating_rules import SeatingRules
from venue_options import replacements, compare
from test_seating import scenario


def room():
    return dict(guests=[{'id':g, 'name':g} for g in 'abcd'],
                tables=[dict(id=t, xMetres=5*i, yMetres=0, headTable=i==0,
                             chairs=[{'id':t+'1'},{'id':t+'2'}]) for i,t in enumerate('xyz')],
                amenities=[dict(id='band', xMetres=0, yMetres=0)], rules=[])


def test_distribution_role_head_proximity_precedence_and_audit():
    plan = room()
    plan['guests'][0]['role'] = 'Host'
    plan['rules'] = [
        dict(type='role', role='Host', tableIds=['x']),
        dict(type='head_table', guests=['b']),
        dict(type='distribution', guests=['c','d'], tableIds=['y','z']),
        dict(type='precedence', guests=['c','d']),
        dict(type='proximity', guests=['d'], amenityId='band', direction='far', distanceMetres=8),
    ]
    result = solve(plan)
    assignment = result['assignments']
    assert [assignment[g][0] for g in 'abcd'] == ['x','x','y','z']
    plan['approved'] = assignment
    plan['neighborPreferences'] = [dict(guestId='c', neighborGuestId='a', value=1)]
    assert audit(plan)['legalPairsChecked'] == 1
    plan['tables'][2]['xMetres'] = 1
    assert solve(plan)['status'] == 'infeasible'
    assert audit(plan)['status'] == 'invalid'


def test_distribution_limit_uses_confirmed_people_and_explicit_tables():
    plan = room()
    plan['guests'][3]['rsvp'] = 'pending'
    plan['rules'] = [dict(type='distribution', guests=list('abcd'), tableIds=list('xyz'))]
    assert len({cid[0] for cid in solve(plan)['assignments'].values()}) == 3
    plan['rules'][0]['tableIds'] = []
    assert solve(plan)['status'] == 'invalid'
    plan['rules'][0]['tableIds'] = ['x','y','z']
    plan['rules'].append(dict(type='together', guests=['a','b']))
    assert solve(plan)['status'] == 'infeasible'


def test_soft_placement_and_family_do_not_override_pins_or_repairs():
    plan = room()
    plan['guests'][0]['pin'] = 'x1'
    plan['guests'][0]['family'] = plan['guests'][1]['family'] = 'Shah'
    plan['guests'][2]['warmPreferred'] = True
    plan['tables'][2]['chairs'][1]['warm'] = True
    plan['rules'] = [
        dict(id='a', type='proximity', guests=['a'], amenityId='band', direction='far', mandatory=False),
        dict(id='b', type='proximity', guests=['b'], amenityId='band', direction='near', mandatory=False)]
    result = solve(plan)
    assert result['assignments']['a'] == 'x1'
    assert result['assignments']['b'] == 'x2'
    assert result['assignments']['c'] == 'z2'
    assert result['optimization']['unmetPreferences'] == ['a']
    plan['approved'] = dict(a='x1', b='y1', c='z1', d='z2')
    assert solve(plan)['assignments'] == plan['approved']


def test_seeded_profile_optimization_cards_and_random_control():
    plan = room()
    plan['tables'].pop()
    for g, tag in zip(plan['guests'], ['jazz','books','jazz','books']):
        g['interests'] = [tag]
    result = solve(plan)
    assert result['assignments'] == solve(plan)['assignments']
    assert result['optimization']['after'] >= result['optimization']['before']
    stats = score(plan, result['assignments'])
    assert stats['socialScore'] == pytest.approx(.6)
    assert stats['lowestFit'] == pytest.approx(.6)
    assert stats['baseline'] == score(plan, result['assignments'])['baseline']
    assert {card['sharedTags'][0] for card in stats['cards']} == {'jazz', 'books'}
    for card in stats['cards']:
        assert all(result['assignments'][g].startswith(card['tableId']) for g in card['guestIds'])
    plan['guests'][0]['interests'] = []
    revised = score(plan, result['assignments'])
    assert any(not card['evidence'] for card in revised['cards'])


def test_directed_chair_preferences_change_order_without_changing_table():
    plan = room()
    plan['tables'] = [dict(id='x', shape='row', chairs=[{'id':str(i)} for i in range(4)])]
    plan['neighborPreferences'] = [dict(guestId='b', neighborGuestId='d', value=1),
                                   dict(guestId='c', neighborGuestId='a', value=1)]
    result = solve(plan)
    assert result['optimization']['neighborUtility'] == 2
    assert audit(dict(plan, approved=result['assignments']))['mutualCount'] == 0


def test_ranked_replacements_and_additional_indoor_table_are_drafts():
    plan = room()
    plan['approved'] = dict(a='x1', b='y1', c='y2', d='z1')
    plan['guests'][3]['pin'] = 'z1'
    original = deepcopy(plan)
    result = replacements(plan, 'x2', ['b','a','d'])
    assert [o['guestId'] for o in result['options']] == ['a','b']
    assert result['unavailable'][0]['guestId'] == 'd'
    assert result['options'][1]['changes'][0]['fromTableId'] == 'y'
    assert plan == original
    plan['guests'][0]['warmRequired'] = True
    table = dict(id='indoor', chairs=[dict(id='i', warm=True)])
    options = compare(plan,[dict(label='No heater'),dict(label='Indoor',addTables=[table])])['options']
    assert options[0]['assignments']['a'] == 'i'
    assert options[1]['status'] == 'infeasible'
    assert len(plan['tables']) == 3


def test_400_nontrivial_profiles_late_family_benchmark():
    plan = scenario()
    for i, guest in enumerate(plan['guests']):
        guest['interests'] = [f'genre-{i%9}', f'artist-{i%11}']
    result = solve(plan)
    assert result['status'] == 'optimal'
    assert result['tableMoves'] == result['chairMoves'] == 1
    assert len(result['changes']) == 4
    assert SeatingRules(plan).valid(result['assignments'])
    fit = score(plan, result['assignments'])
    assert fit['profileCoverage'] == 1
    assert fit['socialScore'] == pytest.approx(result['optimization']['socialScore'])
    assert len(fit['cards']) == 40
    print('400-guest benchmark', {k:result[k] for k in ('status','seconds','tableMoves','optimization')},
          'coverage', fit['profileCoverage'], 'baseline', fit['baseline'])


def test_full_room_can_swap_out_guests_when_heater_fails():
    plan = scenario()
    plan['approved'] = solve(plan)['assignments']
    for guest in plan['guests']:
        if guest['id'] in ('g2-1', 'g2-2'):
            guest['warmRequired'] = True
    for chair in plan['tables'][1]['chairs']:
        chair['warm'] = False
    repair = solve(plan)
    assert repair['status'] == 'optimal'
    assert repair['tableMoves'] == repair['chairMoves'] == repair['tableMoveLowerBound'] == 4
    assert SeatingRules(plan).valid(repair['assignments'])


def test_repair_surfaces_dietary_changes_and_cancelled_pin():
    plan = room()
    plan['approved'] = solve(plan)['assignments']
    plan['approvedGuests'] = deepcopy(plan['guests'])
    plan['guests'][0]['dietary'] = 'No peanuts'
    result = solve(plan)
    assert len(result['changes']) == 1
    assert result['changes'][0]['dietary'] == 'No peanuts'
    assert result['changes'][0]['reason'] == 'Meal changed'
    plan['guests'][0].update(pin=plan['approved']['a'], rsvp='declined')
    assert solve(plan)['status'] == 'invalid'


def test_venue_then_social_then_neighbor_preferences_are_not_interchangeable():
    plan = room()
    plan['tables'].pop()
    for guest, tag in zip(plan['guests'], ['jazz','books','jazz','books']):
        guest['interests'] = [tag]
    plan['neighborPreferences'] = [dict(guestId='a', neighborGuestId='b', value=10000)]
    plan['guests'][0]['family'] = plan['guests'][3]['family'] = 'Rao'
    with_family = solve(plan)
    seats = with_family['assignments']
    assert seats['a'][0] == seats['d'][0]
    plan['groupFamilies'] = False
    with_social = solve(plan)
    seats = with_social['assignments']
    assert seats['a'][0] == seats['c'][0]
    assert with_social['optimization']['neighborUtility'] == 0


def test_selected_compatibility_uses_population_and_marks_missing_unknown():
    plan = room()
    for guest, tag in zip(plan['guests'], ['jazz','books','jazz']):
        guest['interests'] = [tag]
    plan['compareGuestId'] = 'c'
    scores = score(plan)['compatibility']
    assert scores['guestId'] == 'c'
    assert scores['pairs'] == {'a':pytest.approx(.75),'b':0,'d':None}
    plan['compareGuestId'] = 'd'
    assert set(score(plan)['compatibility']['pairs'].values()) == {None}


def test_greedy_hint_first_seats_tied_guest_by_highest_priority():
    plan = room()
    plan['guests'][3]['priority'] = 10
    plan['tables'].pop()
    answer = solve(plan)
    assert answer['greedyHint']
    assert answer['assignments']['d'] == 'x1'


def test_ranked_alternatives_respect_priorities_even_with_lower_combined_score():
    plan = room()
    plan['tables'].pop()
    plan['approved'] = dict(a='x1', b='x2', c='y1', d='y2')
    plan['guests'][0]['family'] = plan['guests'][2]['family'] = 'Shah'
    for guest, tag in zip(plan['guests'], ['jazz','books','books','jazz']):
        guest['interests'] = [tag]
    options = replacements(plan, 'x2', ['d','c'])['options']
    assert [o['guestId'] for o in options] == ['c','d']
    assert [o['tableMoves'] for o in options] == [2,2]
    assert options[0]['optimization']['after'] < options[1]['optimization']['after']


def test_comparisons_reuse_profiles_only_for_unchanged_population(monkeypatch):
    import optimization
    from unittest.mock import Mock
    build = Mock(wraps=optimization.Profiles)
    monkeypatch.setattr(optimization, 'Profiles', build)
    plan = room()
    for guest in plan['guests']:
        guest['interests'] = ['Music']
    results = replacements(plan, 'x1', ['a', 'b', 'c'])
    assert len(results['options']) == 3
    assert build.call_count == 1
    cache = {}
    solve(plan, profile_cache=cache)
    plan['guests'][0]['interests'] = ['Art']
    solve(plan, profile_cache=cache)
    plan['guests'][1]['rsvp'] = 'declined'
    solve(plan, profile_cache=cache)
    assert build.call_count == 4
    assert len(cache) == 1
