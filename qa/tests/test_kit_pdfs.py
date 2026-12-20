"""Mandatory PDF checks on the two original files from the Baithak Codex kit (qa/fixtures/kit/).

Both PDFs are imported independently through the product's own ingestion. expected-roster.json is
reference data for this harness only: nothing in the product reads it.

Documented normalisation before comparison: RSVP and side are lower-cased; Age becomes an integer;
the literal text "None" in Seating needs or Interests means no needs and no interests; Interests is a
comma-separated list. Every other field must match exactly.
"""
import json
import sys
from collections import Counter
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services' / 'solver'))
from baithak.ingestion import extract  # noqa: E402

KIT = ROOT / 'qa' / 'fixtures' / 'kit'
EXPECTED = json.loads((KIT / 'expected-roster.json').read_text())
RECORDS = EXPECTED['records']


@pytest.fixture(scope='module')
def structured():
    return extract((KIT / 'Baithak_Guest_List.pdf').read_bytes(), 'Baithak_Guest_List.pdf')


@pytest.fixture(scope='module')
def names_only():
    return extract((KIT / 'Baithak_400_Names.pdf').read_bytes(), 'Baithak_400_Names.pdf')


def listed(text):
    return [] if text in ('None', '') else [v.strip() for v in text.split(',') if v.strip()]


def expected_row(r):
    return {'externalId': r['Guest ID'], 'name': r['Full name'], 'age': int(r['Age']), 'familyId': r['Family ID'],
            'side': r['Side'].lower(), 'relation': r['Relationship'], 'rsvp': r['RSVP'].lower(), 'meal': r['Meal'],
            'needs': '' if r['Seating needs'] == 'None' else r['Seating needs'], 'interests': listed(r['Interests'])}


def actual_row(g):
    return {'externalId': g.get('externalId'), 'name': g['name'], 'age': g.get('age'), 'familyId': g.get('familyId'),
            'side': g.get('side'), 'relation': g.get('relation'), 'rsvp': g['rsvp'], 'meal': g['meal'],
            'needs': g.get('needs', ''), 'interests': g.get('interests', [])}


def totals(guests):
    meals = Counter(g['meal'] for g in guests)
    return {'people': len(guests), 'meals': dict(meals), 'wheelchairs': sum(bool(g.get('wheelchair')) for g in guests),
            'warmth': sum(bool(g.get('warmRequired')) for g in guests),
            'highchairs': sum(bool(g.get('highchair')) for g in guests)}


def test_structured_pdf_matches_all_ten_fields_with_no_fake_or_missing_guests(structured):
    guests = structured['guests']
    assert structured['unresolved'] == []
    assert len(guests) == 400
    assert [actual_row(g) for g in guests] == [expected_row(r) for r in RECORDS]
    assert [g['sourcePage'] for g in guests] == [r['page'] for r in RECORDS]
    assert len({g['familyId'] for g in guests}) == 112
    assert Counter(g['side'] for g in guests) == {'bride': 200, 'groom': 200}
    assert Counter(g['rsvp'] for g in guests) == {'confirmed': 397, 'pending': 3}


def test_structured_pdf_preserves_the_sharma_family(structured):
    by = {g['externalId']: g for g in structured['guests']}
    assert by['G398']['name'] == 'Riya Sharma' and by['G398']['wheelchair'] and by['G398']['warmRequired']
    assert (by['G399']['name'], by['G400']['name']) == ('Nitin Sharma', 'Pari Sharma')
    assert {by[g]['rsvp'] for g in ('G398', 'G399', 'G400')} == {'pending'}


def test_structured_pdf_totals_before_and_after_the_sharmas_confirm(structured):
    guests = structured['guests']
    assert totals([g for g in guests if g['rsvp'] == 'confirmed']) == EXPECTED['initial']
    assert totals(guests) == EXPECTED['after_sharma']


def test_names_only_pdf_has_the_same_400_names_in_order_and_infers_nothing(names_only):
    guests = names_only['guests']
    assert names_only['unresolved'] == []
    assert [g['name'] for g in guests] == [r['Full name'] for r in RECORDS]
    for g in guests:
        assert {'rsvp', 'meal', 'family', 'side', 'type'} <= set(g['unknown'])
        assert g['family'] == '' and g['meal'] == '' and 'age' not in g and 'side' not in g
        assert not (g['wheelchair'] or g['warmRequired'] or g['highchair'])
