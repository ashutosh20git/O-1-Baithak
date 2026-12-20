"""One pass through the Python pipeline on the synthetic 400-guest roster:
document → guests → graph → question and name resolution → typed rules → validation → venue → seating
→ independent check → late confirmation repair → measures. Each stage feeds the next."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services' / 'solver'))
sys.path.insert(0, str(ROOT / 'qa'))
from checker import moves, violations  # noqa: E402
from solver import solve  # noqa: E402
from baithak import analytics  # noqa: E402
from baithak.commands import parse, validate_rule  # noqa: E402
from baithak.guest_graph import answer, build_graph  # noqa: E402
from baithak.ingestion import extract  # noqa: E402


def test_the_pipeline_from_document_to_repaired_seating():
    # F04, F05: parse the document and extract guests.
    guests = extract((ROOT / 'qa' / 'fixtures' / 'documents' / 'guest-list.csv').read_bytes(), 'guest-list.csv')['guests']
    for g in guests:
        g['id'] = g['externalId']
    assert len(guests) == 400 and sum(g['rsvp'] == 'confirmed' for g in guests) == 397

    # F06: the current graph answers a roster question from the extracted guests.
    graph = build_graph(guests)
    reply = answer(graph, 'Who needs a wheelchair?', [])
    assert reply['message'].startswith('I found 6 guests') and 'Riya Sharma' in reply['message']

    # F09: entity resolution never acts on a near miss; it asks.
    near = answer(graph, 'Where is Raj Gosh?', [])
    assert near['graphMatches'] == [] and near['suggestions'][0]['name'] == 'Raj Ghosh'

    # F12: the venue.
    tables = [{'id': f't{i}', 'name': f'Table {i}', 'xMetres': 3 + ((i - 1) % 8) * 4, 'yMetres': 6 + ((i - 1) // 8) * 4,
               'chairs': [{'id': f't{i}c{c}', 'wheelchair': c == 0, 'warm': c < 2} for c in range(10)]} for i in range(1, 45)]
    amenities = [{'id': 'a-stage', 'name': 'Stage', 'type': 'stage', 'xMetres': 18, 'yMetres': 1}]
    venue = {'widthMetres': 36, 'heightMetres': 30}

    # F07, F08, F10: typed instructions become rules; F11: each passes the shared validator.
    rules = []
    for text in ['Seat Riya Sharma near the stage within 8 metres', 'Keep Raj Deshpande and Raj Ghosh apart',
                 'Neha Kulkarni must sit at table 12']:
        parsed = parse(text, guests, tables, amenities, venue, rules)
        assert parsed['unresolved'] == [] and len(parsed['rules']) == 1, text
        rule = parsed['rules'][0]
        validate_rule(rule, {g['id'] for g in guests}, {t['id'] for t in tables}, {'a-stage'})
        rules.append(rule)
    assert [r['type'] for r in rules] == ['proximity', 'apart', 'fixed_table']

    # F13, F14: a first seating for the 397 confirmed, checked independently.
    plan = {'guests': guests, 'tables': tables, 'amenities': amenities, 'venue': venue, 'rules': rules}
    first = solve(plan, seconds=60)
    assert first['status'] in ('feasible', 'optimal')
    assert violations(plan, first['assignments']) == []
    assert first['assignments']['G005'].startswith('t12c')

    # F16: family F112 confirms; the repair keeps everyone else in place and Riya near the stage.
    late = dict(plan, approved=first['assignments'],
                guests=[dict(g, rsvp='confirmed') if g['family'] == 'F112' else g for g in guests])
    repaired = solve(late, seconds=60)
    assert repaired['status'] in ('feasible', 'optimal')
    assert violations(late, repaired['assignments']) == []
    chair_table = {c['id']: t['id'] for t in tables for c in t['chairs']}
    table_moves, _ = moves(first['assignments'], repaired['assignments'], chair_table)
    # Riya needs the warm wheelchair chair at one of the two tables near the stage; whoever holds it moves,
    # with the family members the care rules keep together. Every move must say why, and the proof must
    # say exactly what is certified.
    moved = [c for c in repaired['changes'] if c.get('fromChairId')]
    assert table_moves == len(moved) == repaired['tableMoves'] <= 4 and len(repaired['assignments']) == 400
    assert all(c['reason'].startswith(('Freed a place', 'Stays with')) for c in moved)
    assert repaired['status'] == 'optimal' or repaired['proof'].startswith('Valid seating. Preference quality and minimum movement are not certified')
    riya = next(t for t in tables if t['id'] == chair_table[repaired['assignments']['G398']])
    assert ((riya['xMetres'] - 18) ** 2 + (riya['yMetres'] - 1) ** 2) ** .5 <= 8
    assert repaired['assignments']['G398'].endswith('c0')  # the warm wheelchair chair

    # Q07, Q08, Q11 on the result.
    access = analytics.accessibility(late, repaired['assignments'])
    assert access['needs']['wheelchair']['met'] == access['needs']['wheelchair']['total'] == 6
    # The two Rajs are apart, so the meter stays below the same-table weight (70); it still reports how near.
    meter = analytics.drama(late, repaired['assignments'])
    assert meter['status'] == 'complete' and meter['pairCount'] == 1 and meter['score'] < 70
