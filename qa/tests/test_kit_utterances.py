"""The kit's 24 utterances (qa/fixtures/kit/utterances.json), each in a fresh session on the roster imported
from the kit's structured PDF. Instructions go through baithak.commands.parse (the product's canonical
typed commands) and roster questions through baithak.guest_graph.answer. Each expectation in the file is
written below as assertions on IDs, rule strength, negation, clarification and side effects.
"""
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services' / 'solver'))
from baithak.commands import parse  # noqa: E402
from baithak.guest_graph import answer, build_graph  # noqa: E402
from baithak.ingestion import extract  # noqa: E402

KIT = ROOT / 'qa' / 'fixtures' / 'kit'
UTTERANCES = {u['id']: u for u in json.loads((KIT / 'utterances.json').read_text())}
TABLES = [{'id': f'T{i}', 'name': f'Table {i}', 'xMetres': 4 + ((i - 1) % 8) * 4, 'yMetres': 4 + ((i - 1) // 8) * 5}
          for i in range(1, 41)]
AMENITIES = [{'id': 'a-stage', 'name': 'Stage', 'type': 'stage', 'xMetres': 18, 'yMetres': 0},
             {'id': 'a-ent', 'name': 'Main entrance', 'type': 'entrance', 'xMetres': 0, 'yMetres': 30},
             {'id': 'a-dj', 'name': 'DJ', 'type': 'dj', 'xMetres': 36, 'yMetres': 10}]


@pytest.fixture(scope='module')
def roster():
    guests = extract((KIT / 'Baithak_Guest_List.pdf').read_bytes(), 'Baithak_Guest_List.pdf')['guests']
    for g in guests:
        g['id'] = g['externalId']
    return guests


def run(uid, roster, rules=(), guests=None):
    return parse(UTTERANCES[uid]['input'], guests or roster, TABLES, AMENITIES, {'widthMetres': 36, 'heightMetres': 30}, list(rules))


def ask(uid, roster):
    return answer(build_graph(roster), UTTERANCES[uid]['input'], [])


def only(result, **counts):
    for key in ('rules', 'guestNeeds', 'edits', 'guestUpdates'):
        assert len(result.get(key, [])) == counts.get(key, 0), (key, result.get(key))


def test_all_24_are_covered():
    assert len(UTTERANCES) == 24


def test_utt01_separation(roster):
    r = run('UTT-01', roster)
    only(r, rules=1)
    assert r['rules'][0] == {**r['rules'][0], 'type': 'apart', 'guests': ['G006', 'G206'], 'mandatory': True}
    assert not r['unresolved']


def test_utt02_ambiguous_raj_is_asked_not_applied(roster):
    r = run('UTT-02', roster)
    only(r)
    assert any('G006' in u and 'G341' in u for u in r['unresolved'])


def test_utt03_fuzzy_name_is_suggested_never_applied(roster):
    r = run('UTT-03', roster)
    only(r)
    assert any('Raj Deshpande' in u for u in r['unresolved'])


def test_utt04_unregistered_nickname_asks_and_a_mapping_stays_in_its_event(roster):
    r = run('UTT-04', roster)
    only(r)
    assert any('Dadi' in u for u in r['unresolved'])
    mapped = [dict(g, aliases=['Dadi']) if g['id'] == 'G003' else g for g in roster]
    r = run('UTT-04', roster, guests=mapped)
    # Dadi is now G003; the only open question is how close "near" is, a required proximity.
    assert not any('Dadi' in u for u in r['unresolved']) and any('How close' in u for u in r['unresolved'])
    preferred = parse('Seat Dadi near the entrance if possible', mapped, TABLES, AMENITIES, None, [])
    assert [(x['guests'], x['amenityId'], x['mandatory']) for x in preferred['rules']] == [(['G003'], 'a-ent', False)]
    other_event = run('UTT-04', roster)  # another event's roster has no such mapping
    assert other_event['rules'] == [] and any('Dadi' in u for u in other_event['unresolved'])


def test_utt05_negated_together_is_separation(roster):
    r = run('UTT-05', roster)
    only(r, rules=1)
    assert r['rules'][0]['type'] == 'apart' and sorted(r['rules'][0]['guests']) == ['G006', 'G206']


def test_utt06_not_needing_to_sit_together_relaxes_and_never_separates(roster):
    r = run('UTT-06', roster)
    only(r)
    assert r['notes']
    existing = [{'id': 'r1', 'type': 'together', 'guests': ['G006', 'G206'], 'mandatory': True}]
    r = run('UTT-06', roster, rules=existing)
    only(r, edits=1)
    assert r['edits'][0]['ruleId'] == 'r1'


def test_utt07_negated_group_together_never_makes_a_together_rule(roster):
    r = run('UTT-07', roster)
    assert not any(x['type'] == 'together' for x in r['rules'])
    assert r['unresolved']


def test_utt08_required_warmth_and_optional_proximity(roster):
    r = run('UTT-08', roster)
    assert r['guestNeeds'] == [{'guestId': 'G003', 'warmRequired': True}]
    assert [(x['type'], x['guests'], x['amenityId'], x['mandatory']) for x in r['rules']] == [('proximity', ['G003'], 'a-ent', False)]
    assert not r['unresolved']


def test_utt09_correction_leaves_one_placement_at_t12(roster):
    r = run('UTT-09', roster)
    only(r, rules=1)
    assert (r['rules'][0]['guests'], r['rules'][0]['tableId']) == (['G005'], 'T12')
    assert not r['unresolved']


def test_utt10_contradictory_hard_rules_are_a_conflict_not_a_proposal(roster):
    r = run('UTT-10', roster)
    only(r)
    assert r['conflicts'] and sorted(r['conflicts'][0]['guests']) == ['G003', 'G005']


def test_utt11_who_is_g398_reads_only(roster):
    a = ask('UTT-11', roster)
    assert 'Riya Sharma' in a['message'] and 'F112' in a['message'] and 'pending' in a['message']
    assert 'wheelchair' in a['message'] and 'warmth' in a['message']
    assert a['sources'] == [{'ref': '@398', 'row': 26, 'page': 16}]


def test_utt12_the_rest_of_f112(roster):
    a = ask('UTT-12', roster)
    assert 'Nitin Sharma' in a['message'] and 'Pari Sharma' in a['message'] and 'Riya' not in a['message']
    assert len(a['graphMatches']) == 2


def test_utt13_wheelchair_count_before_and_after_confirmation(roster):
    assert len(ask('UTT-13', roster)['graphMatches']) == 5
    confirmed = [dict(g, rsvp='confirmed') for g in roster]
    assert len(ask('UTT-13', confirmed)['graphMatches']) == 6


def test_utt14_highchairs(roster):
    a = ask('UTT-14', roster)
    assert sorted(roster[i]['externalId'] for i in a['graphMatches']) == ['G057', 'G182', 'G224', 'G248']


def test_utt15_sharma_confirmation_preview(roster):
    r = run('UTT-15', roster)
    assert sorted(u['guestId'] for u in r['guestUpdates']) == ['G398', 'G399', 'G400']
    assert {u['rsvp'] for u in r['guestUpdates']} == {'confirmed'}
    assert r['guestNeeds'] == [{'guestId': 'G398', 'wheelchair': True, 'warmRequired': True}]
    assert {(x['type'], frozenset(x['guests'])) for x in r['rules']} == {
        ('together', frozenset({'G398', 'G399', 'G400'})), ('together', frozenset({'G399', 'G400'}))}
    assert not r['unresolved']


def test_utt16_warm_seat_keeps_rsvp_and_other_needs(roster):
    r = run('UTT-16', roster)
    only(r, guestNeeds=1)
    assert r['guestNeeds'] == [{'guestId': 'G398', 'warmRequired': True}]  # wheelchair untouched, RSVP untouched


def test_utt17_what_if_is_a_preview(roster):
    r = run('UTT-17', roster)
    assert r['whatIf'] is True and [x['tableId'] for x in r['rules']] == ['T12']


def test_utt18_missing_table_is_rejected(roster):
    r = run('UTT-18', roster)
    only(r)
    assert any('not in this room' in u for u in r['unresolved'])


def test_utt19_five_metres_kept_and_dj_distance_asked(roster):
    r = run('UTT-19', roster)
    assert [(x['amenityId'], x['direction'], x['distanceMetres']) for x in r['rules']] == [('a-stage', 'near', 5.0)]
    assert any('How far' in u for u in r['unresolved'])


def test_utt20_hindi_separation(roster):
    r = run('UTT-20', roster)
    only(r, rules=1)
    assert r['rules'][0]['type'] == 'apart' and sorted(r['rules'][0]['guests']) == ['G006', 'G206']


def test_utt21_hinglish_needs_without_rsvp_change(roster):
    r = run('UTT-21', roster)
    only(r, guestNeeds=1)
    assert r['guestNeeds'] == [{'guestId': 'G398', 'wheelchair': True, 'warmRequired': True}]


def test_utt22_marathi_separation(roster):
    r = run('UTT-22', roster)
    only(r, rules=1)
    assert r['rules'][0]['type'] == 'apart' and sorted(r['rules'][0]['guests']) == ['G006', 'G206']


def test_utt23_raj_resolved_first_and_no_invented_uncle(roster):
    r = run('UTT-23', roster)
    only(r)
    assert any('G006' in u and 'G341' in u for u in r['unresolved'])


def test_utt24_placement_kept_and_horoscope_flagged(roster):
    r = run('UTT-24', roster)
    assert [(x['guests'], x['tableId']) for x in r['rules']] == [(['G005'], 'T8')]
    assert any('horoscope' in u for u in r['unresolved'])
