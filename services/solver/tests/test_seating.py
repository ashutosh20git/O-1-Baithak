import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from solver import solve
from baithak.ingestion import extract
import io
import zipfile

def scenario():
    tables = [{'id': str(i), 'name': f'Table {i}', 'chairs': [{'id': f'{i}-{j}', 'label': str(j), 'warm': True, 'wheelchair': i == 8 and j == 9} for j in range(1, 11)]} for i in range(1, 41)]
    guests, approved = [], {}
    for table in tables:
        used = 8 if table['id'] == '8' else 9 if table['id'] == '12' else 10
        for chair in table['chairs'][:used]:
            gid = 'g' + chair['id']
            guests.append({'id': gid, 'name': 'Neha' if gid == 'g8-8' else gid, 'rsvp': 'confirmed', 'pin': chair['id'] if table['id'] == '8' and int(chair['label']) <= 7 else None})
            approved[gid] = chair['id']
    late = [{'id': f'late{i}', 'name': f'Late {i}', 'rsvp': 'confirmed', 'wheelchair': i == 0, 'warmRequired': i == 0} for i in range(3)]
    return {'guests': guests + late, 'tables': tables, 'approved': approved, 'rules': [{'type': 'together', 'guests': [g['id'] for g in late]}]}

def test_400_guest_repair_and_pin():
    plan = scenario()
    answer = solve(plan, 20)
    assert answer['status'] == 'optimal', answer
    assert len(answer['assignments']) == len(set(answer['assignments'].values())) == 400
    assert answer['tableMoves'] == answer['chairMoves'] == answer['tableMoveLowerBound'] == 1
    assert answer['assignments']['late0'] == '8-9'
    assert answer['assignments']['g8-8'].startswith('12-')
    assert all(answer['assignments'][f'g8-{n}'] == f'8-{n}' for n in range(1, 8))
    next(g for g in plan['guests'] if g['id'] == 'g8-8')['pin'] = '8-8'
    failure = solve(plan, 20)
    assert failure['status'] == 'infeasible'
    assert 'suitable chairs' in failure['messages'][0]

def test_transitive_together_and_apart_conflict():
    guests = [{'id': x, 'name': x, 'rsvp': 'confirmed'} for x in 'abc']
    plan = {'guests': guests, 'tables': [{'id': 't', 'chairs': [{'id': str(i)} for i in range(3)]}], 'rules': [{'type':'together','guests':['a','b']}, {'type':'together','guests':['b','c']}, {'type':'apart','guests':['a','c']}]}
    assert solve(plan)['status'] == 'infeasible'

def test_import_keeps_duplicate_names_and_unresolved_rows():
    result = extract(b'Name,Family,RSVP\nRaj,Sharma,yes\nRaj,Mehta,yes\n,Other,yes\n', 'guest.csv')
    assert len(result['guests']) == 2 and result['guests'][0]['id'] != result['guests'][1]['id']
    assert result['guests'][0]['name'] == result['guests'][1]['name'] == 'Raj'
    assert len(result['unresolved']) == 1

def test_unknown_warmth_is_not_suitable():
    plan = {'guests': [{'id':'g','name':'Dadi','rsvp':'confirmed','warmRequired':True}], 'tables':[{'id':'t','chairs':[{'id':'c'}]}], 'rules':[]}
    result = solve(plan)
    assert result['status'] == 'infeasible'
    assert 'require warm chairs' in result['messages'][0]

def test_repair_counts_move_when_old_table_was_removed():
    plan = {'guests': [{'id':'g','name':'Guest','rsvp':'confirmed'}], 'tables':[{'id':'new','chairs':[{'id':'new-chair'}]}], 'rules':[], 'approved': {'g':'old-chair'}, 'approvedChairTables': {'old-chair':'old'}}
    result = solve(plan)
    assert result['tableMoves'] == 1 and result['chairMoves'] == 1

def test_xlsx_extracts_columns_by_heading_without_running_formulas():
    buffer = io.BytesIO()
    worksheet = '''<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Meal</t></is></c><c r="B1" t="inlineStr"><is><t>Name</t></is></c><c r="C1" t="inlineStr"><is><t>RSVP</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Jain</t></is></c><c r="B2" t="inlineStr"><is><t>Neha</t></is></c><c r="C2" t="inlineStr"><is><t>confirmed</t></is></c></row></sheetData></worksheet>'''
    with zipfile.ZipFile(buffer, 'w') as archive: archive.writestr('xl/worksheets/sheet1.xml', worksheet)
    result = extract(buffer.getvalue(), 'guests.xlsx')
    assert result['guests'][0]['name'] == 'Neha'
    assert result['guests'][0]['meal'] == 'Jain'
    assert result['guests'][0]['rsvp'] == 'confirmed'

def test_initial_400_guest_plan_is_chair_valid():
    tables = [{'id': str(i), 'chairs': [{'id': f'{i}-{j}', 'warm': i < 5, 'wheelchair': i == 0 and j == 0} for j in range(10)]} for i in range(40)]
    guests = [{'id': str(i), 'name': f'Guest {i}', 'rsvp': 'confirmed', 'warmRequired': i == 0, 'wheelchair': i == 0} for i in range(400)]
    plan = {'guests': guests, 'tables': tables, 'rules': [{'type':'apart','guests':['1','2']},{'type':'together','guests':['3','4','5']}]}
    result = solve(plan, 20)
    assert result['status'] == 'feasible', result
    assert len(set(result['assignments'].values())) == 400
    assert result['assignments']['0'] == '0-0'
    assert result['assignments']['1'].split('-')[0] != result['assignments']['2'].split('-')[0]
    assert len({result['assignments'][x].split('-')[0] for x in ['3','4','5']}) == 1

def test_unrecognized_accessibility_requirement_is_unresolved():
    result = extract(b'Name,RSVP,Wheelchair\nA,confirmed,maybe\nB,confirmed,yes\n', 'guest.csv')
    assert len(result['unresolved']) == 1
    assert result['guests'][0]['name'] == 'B' and result['guests'][0]['wheelchair'] is True
