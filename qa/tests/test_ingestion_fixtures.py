"""Ingestion acceptance on SYNTHETIC fixtures (qa/fixtures). The original PDFs were not available;
these documents are rebuilt from the brief's counts by qa/fixtures/build.mjs. The expected roster
is harness reference data only: product code never reads it."""
import csv
import io
import json
import random
import sys
from collections import Counter
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services' / 'solver'))
from baithak.ingestion import extract  # noqa: E402

DOCS = ROOT / 'qa' / 'fixtures' / 'documents'
EXPECTED = json.loads((ROOT / 'qa' / 'fixtures' / 'expected-roster.json').read_text())
GUESTS = EXPECTED['guests']
STRUCTURED = ['guest-list.csv', 'guest-list.tsv', 'guest-list.json', 'guest-list.xlsx', 'guest-list.xls',
              'guest-list.docx', 'guest-list.doc', 'guest-list.pdf']


def read(name):
    return extract((DOCS / name).read_bytes(), name)


@pytest.fixture(scope='module')
def results():
    return {name: read(name) for name in STRUCTURED + ['names-only.pdf', 'pasted-names.txt', 'scanned-names.pdf']}


@pytest.mark.parametrize('name', STRUCTURED)
def test_structured_formats_match_the_roster_field_by_field(results, name):
    result = results[name]
    assert not result['unresolved'], result['unresolved'][:3]
    guests = sorted(result['guests'], key=lambda g: g['externalId'])
    assert len(guests) == 400
    for got, want in zip(guests, GUESTS):
        assert got['externalId'] == want['id'] and got['name'] == want['name'], (got, want)
        assert got['familyId'] == want['familyId'] and got['family'] == want['familyId']
        assert got['side'] == want['side'].lower() and got['relation'] == want['relation']
        assert got['rsvp'] == want['rsvp'].lower() and got['meal'] == want['meal']
        assert got['type'] == {'Infant': 'infant', 'Child': 'child'}.get(want['age'], 'adult')
        assert got.get('wheelchair', False) == ('Wheelchair' in want['needs'])
        assert got.get('warmRequired', False) == ('Warmth' in want['needs'])
        assert got.get('highchair', False) == ('Highchair' in want['needs'])
        assert got.get('notes', '') == want['notes']
        # All ten source columns are kept verbatim for review.
        assert got['source']['Guest ID'] == want['id'] and got['source']['Guest Name'] == want['name']
        assert len(got['source']) == sum(1 for v in [want['id'], want['name'], want['familyId'], want['side'], want['relation'],
                                                      want['age'], want['rsvp'], want['meal'], '; '.join(want['needs']), want['notes']] if v)
        assert 'unknown' not in got


@pytest.mark.parametrize('name', STRUCTURED)
def test_structured_formats_reproduce_the_brief_counts(results, name):
    guests = results[name]['guests']
    confirmed = [g for g in guests if g['rsvp'] == 'confirmed']
    assert len({g['familyId'] for g in guests}) == 112
    assert Counter(g['side'] for g in guests) == {'bride': 200, 'groom': 200}
    assert len(confirmed) == 397 and sum(g['rsvp'] == 'pending' for g in guests) == 3
    assert Counter(g['meal'] for g in confirmed) == {'Vegetarian': 219, 'Non-vegetarian': 122, 'Jain': 37, 'Vegan': 15, 'Infant': 4}
    assert Counter(g['meal'] for g in guests)['Vegetarian'] == 222  # after F112 confirms
    assert sum(bool(g.get('wheelchair')) for g in confirmed) == 5 and sum(bool(g.get('wheelchair')) for g in guests) == 6
    assert sum(bool(g.get('highchair')) for g in guests) == 4
    riya = next(g for g in guests if g['externalId'] == 'G398')
    assert riya['name'] == 'Riya Sharma' and riya['warmRequired'] and riya['wheelchair'] and riya['rsvp'] == 'pending'
    assert {g['name'] for g in guests if g['externalId'] in ('G399', 'G400')} == {'Nitin Sharma', 'Pari Sharma'}


def test_ids_are_stable_across_formats_and_reimports(results):
    ids = {name: {g['externalId']: g['id'] for g in results[name]['guests']} for name in STRUCTURED}
    first = ids[STRUCTURED[0]]
    assert all(other == first for other in ids.values())
    assert {g['externalId']: g['id'] for g in read('guest-list.csv')['guests']} == first
    assert len(set(first.values())) == 400


def test_names_only_pdf_is_the_same_400_names_in_order(results):
    """The 464-name incident: page titles, dates, headings and footers were imported as guests."""
    result = results['names-only.pdf']
    assert [g['name'] for g in result['guests']] == [g['name'] for g in GUESTS]
    assert not result['unresolved']
    assert len(result['skipped']) == 64  # 16 pages x (title, date, heading, footer)
    for guest in result['guests']:
        assert guest['rsvp'] == 'pending' and guest['meal'] == '' and guest['family'] == ''
        assert set(guest['unknown']) == {'rsvp', 'meal', 'family', 'side', 'relation', 'type', 'needs'}
        assert 'externalId' not in guest and 'wheelchair' not in guest or guest['wheelchair'] is False


def test_pasted_names_and_duplicates(results):
    result = results['pasted-names.txt']
    assert [g['name'] for g in result['guests']] == [g['name'] for g in GUESTS]
    amit = [d for d in results['guest-list.csv']['duplicates'] if d['name'] == 'Amit Shah']
    assert len(amit) == 1 and len(amit[0]['guestIds']) == 2 and amit[0]['sameFamily'] is False
    assert len(set(g['id'] for g in result['guests'])) == 400


def test_scanned_pdf_is_read_by_ocr_and_flagged(results):
    result = results['scanned-names.pdf']
    names = [g['name'] for g in result['guests']]
    want = [g['name'] for g in GUESTS[:100]]
    exact = sum(a == b for a, b in zip(names, want))
    assert len(names) == 100 and exact >= 98, (exact, [(a, b) for a, b in zip(names, want) if a != b])
    assert all(g['ocr'] for g in result['guests'])
    assert any('OCR' in w for w in result['warnings'])


def test_identical_and_non_latin_names_get_distinct_stable_ids():
    names = ['राज देशपांडे', 'राज देशपांडे', 'Raj Deshpande', 'Zoë Fernandes', 'Zoe Fernandes']
    first = extract(json.dumps(names, ensure_ascii=False).encode(), 'names.json')
    again = extract(json.dumps(names, ensure_ascii=False).encode(), 'names.json')
    ids = [g['id'] for g in first['guests']]
    assert len(set(ids)) == 5 and ids == [g['id'] for g in again['guests']]
    assert {tuple(d['rows']) for d in first['duplicates']} == {(1, 2), (4, 5)}


def test_duplicate_guest_ids_are_unresolved_not_merged():
    data = b'Guest ID,Name\nG001,Asha\nG001,Ravi\n'
    result = extract(data, 'list.csv')
    assert [g['name'] for g in result['guests']] == ['Asha']
    assert 'used twice' in result['unresolved'][0]['reason']


def test_macros_are_never_run_and_are_reported():
    import zipfile
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w') as z:
        z.writestr('xl/worksheets/sheet1.xml', '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
                   '<row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Asha</t></is></c></row>'
                   '</sheetData></worksheet>')
        z.writestr('xl/vbaProject.bin', b'Attribute VB_Name = "AutoOpen"\nShell "rm -rf /"')
    result = extract(buffer.getvalue(), 'list.xlsm')
    assert [g['name'] for g in result['guests']] == ['Asha']
    assert any('Macros' in w for w in result['warnings'])


# ---------------------------------------------------------------- held-out variants
# Built here with a different seed and layout from the development fixtures, and never used to tune the parser.

def held_out_rows(seed):
    rng = random.Random(seed)
    rows = [dict(g) for g in GUESTS]
    rng.shuffle(rows)
    return rows[:120]


@pytest.mark.parametrize('seed', [7, 11, 29])
def test_held_out_reordered_renamed_columns_with_extras(seed):
    rows = held_out_rows(seed)
    headings = {'Full Name': 'name', 'Household ID': 'familyId', 'Bride or Groom': 'side', 'Phone': None,
                'RSVP Status': 'rsvp', 'Meal Choice': 'meal', 'Guest No': 'id', 'Special Needs': 'needs'}
    order = list(headings)
    random.Random(seed).shuffle(order)
    out = io.StringIO()
    writer = csv.writer(out, delimiter=';' if seed == 7 else ',')
    writer.writerow(order)
    for g in rows:
        writer.writerow(['98200 00000' if h == 'Phone' else '; '.join(g['needs']) if headings[h] == 'needs' else g[headings[h]] for h in order])
    text = ('Sharma–Deshpande wedding\nInvitation export\n\n' + out.getvalue()).replace(';', '\t') if seed == 7 else out.getvalue()
    result = extract(text.encode('utf-8-sig'), 'list.tsv' if seed == 7 else 'list.csv')
    assert not result['unresolved']
    got = {g['externalId']: g for g in result['guests']}
    assert len(got) == 120
    for want in rows:
        g = got[want['id']]
        assert (g['name'], g['familyId'], g['side'], g['rsvp'], g['meal']) == (want['name'], want['familyId'], want['side'].lower(), want['rsvp'].lower(), want['meal'])
        assert g.get('wheelchair', False) == ('Wheelchair' in want['needs'])
        assert g['source']['Phone'] == '98200 00000'


def test_held_out_numbered_and_bulleted_name_list():
    rows = held_out_rows(3)
    lines = ['GUEST LIST', ''] + [f'{n}. {g["name"]}' if n % 2 else f'• {g["name"]}' for n, g in enumerate(rows, 1)] + ['', 'Page 1 of 1']
    result = extract('\n'.join(lines).encode(), 'list.txt')
    assert [g['name'] for g in result['guests']] == [g['name'] for g in rows]


def test_scans_without_ocr_installed_get_a_clear_message(monkeypatch):
    import baithak.ingestion as ingestion
    monkeypatch.setattr(ingestion.shutil, 'which', lambda name: None)
    with pytest.raises(ValueError, match='OCR is not available'):
        extract((DOCS / 'scanned-names.pdf').read_bytes(), 'scan.pdf')


def test_ocr_page_limit_is_enforced(monkeypatch):
    import baithak.ingestion as ingestion
    monkeypatch.setattr(ingestion, 'MAX_OCR_PAGES', 2)
    with pytest.raises(ValueError, match='up to 2 pages'):
        extract((DOCS / 'scanned-names.pdf').read_bytes(), 'scan.pdf')
