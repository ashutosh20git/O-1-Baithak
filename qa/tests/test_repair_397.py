"""repair-397: the synthetic roster seated at 40 tables of 10, then family F112 confirms.

Built so the answer is forced and checkable: Table 8 holds Neha Kulkarni (G005) at C1 and seven pinned
guests at C2-C8; its C9 is the only chair in the room that is both warm and wheelchair-suitable; the only
other free chair is Table 12-C10. F112 (G398 Riya Sharma, warmth and wheelchair; G399 Nitin; G400 Pari)
must sit together. Every result is also verified by qa/checker.py, which does not share solver code.
"""
import copy
import sys
from collections import Counter
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services' / 'solver'))
sys.path.insert(0, str(ROOT / 'qa'))
from checker import moves, violations  # noqa: E402
from solver import solve  # noqa: E402
from baithak import analytics  # noqa: E402
from baithak.ingestion import extract  # noqa: E402


def chair(t, c):
    return f'T{t}-C{c}'


@pytest.fixture(scope='module')
def wedding():
    guests = extract((ROOT / 'qa' / 'fixtures' / 'documents' / 'guest-list.csv').read_bytes(), 'guest-list.csv')['guests']
    by = {g['externalId']: g for g in guests}
    for g in guests:
        g['id'] = g['externalId']
    tables = [{'id': f'T{t}', 'name': f'Table {t}', 'xMetres': 3 + ((t - 1) % 8) * 4, 'yMetres': 3 + ((t - 1) // 8) * 4,
               'chairs': [{'id': chair(t, c), 'label': str(c)} for c in range(1, 11)]} for t in range(1, 41)]
    chairs = {c['id']: c for t in tables for c in t['chairs']}
    chairs[chair(8, 9)].update(warm=True, wheelchair=True)
    confirmed = [g for g in guests if g['rsvp'] == 'confirmed']
    families = {}
    for g in confirmed:
        families.setdefault(g['family'], []).append(g)
    neha = by['G005']
    plain = lambda fam: not any(g.get('wheelchair') or g.get('warmRequired') for g in fam)  # noqa: E731
    # Seven pinned guests at Table 8: whole families without chair needs, taken from the end of the list.
    candidates = [f for f in sorted(families, reverse=True) if f != neha['family'] and plain(families[f])]

    def exactly(n, start=0):
        if n == 0:
            return []
        for i in range(start, len(candidates)):
            size = len(families[candidates[i]])
            if size <= n:
                rest = exactly(n - size, i + 1)
                if rest is not None:
                    return [candidates[i]] + rest
        return None
    pinned = [g for f in exactly(7) for g in families[f]]
    assert len(pinned) == 7
    approved = {'G005': chair(8, 1)}
    for i, g in enumerate(pinned, 2):
        approved[g['id']] = g['pin'] = chair(8, i)
    # Everyone else: whole families packed first-fit into the other tables, as a planner would seat them.
    reserved = {chair(8, c) for c in range(1, 11)} | {chair(12, 10)}
    free = {t['id']: [c['id'] for c in t['chairs'] if c['id'] not in reserved] for t in tables}
    for fam_id, fam in sorted(families.items(), key=lambda item: -len(item[1])):  # largest first packs exactly
        fam = [g for g in fam if g['id'] not in approved]
        if not fam:
            continue
        tid = next((t for t, cs in free.items() if len(cs) >= len(fam)), None)
        if tid is None:
            # No table holds them all: children and one adult together, the other adults wherever chairs remain.
            kids = [g for g in fam if g.get('type') in ('child', 'infant')]
            adults = [g for g in fam if g not in kids]
            core = kids + adults[:1] if kids else adults[:1]
            places = [next(t for t, cs in free.items() if len(cs) >= len(core))] * len(core)
            places += [next(t for t, cs in free.items() if len(cs) > sum(p == t for p in places)) for _ in adults[len(core) - len(kids):]]
            fam = core + adults[len(core) - len(kids):]
        else:
            places = [tid] * len(fam)
        for g, tid in zip(fam, places):
            cid = free[tid].pop(0)
            approved[g['id']] = cid
            if g.get('wheelchair'):
                chairs[cid]['wheelchair'] = True
            if g.get('warmRequired'):
                chairs[cid]['warm'] = True
    assert len(approved) == 397 and neha['name'] == 'Neha Kulkarni'
    rules = [{'id': 'F112 together', 'type': 'together', 'guests': ['G398', 'G399', 'G400']}]
    return {'guests': guests, 'tables': tables, 'rules': rules, 'amenities': [], 'approved': approved,
            'venue': {'widthMetres': 34, 'heightMetres': 22}}


def confirm_f112(plan):
    plan = copy.deepcopy(plan)
    for g in plan['guests']:
        if g['family'] == 'F112':
            g['rsvp'] = 'confirmed'
    return plan


def test_the_brief_counts_change_as_stated(wedding):
    before = [g for g in wedding['guests'] if g['rsvp'] == 'confirmed']
    after = [g for g in confirm_f112(wedding)['guests'] if g['rsvp'] == 'confirmed']
    meals = lambda gs: Counter(g['meal'] for g in gs)  # noqa: E731
    assert (len(before), len(after)) == (397, 400)
    assert (meals(before)['Vegetarian'], meals(after)['Vegetarian']) == (219, 222)
    assert (sum(bool(g.get('wheelchair')) for g in before), sum(bool(g.get('wheelchair')) for g in after)) == (5, 6)
    riya = next(g for g in wedding['guests'] if g['id'] == 'G398')
    assert riya['name'] == 'Riya Sharma' and riya.get('warmRequired') and riya.get('wheelchair')


def test_the_approved_chart_is_valid(wedding):
    assert violations(wedding, wedding['approved']) == []


def test_confirming_f112_moves_only_neha(wedding):
    plan = confirm_f112(wedding)
    result = solve(plan, seconds=60)
    a = result['assignments']
    assert result['status'] == 'optimal'
    assert violations(plan, a) == []
    assert a['G005'] == chair(12, 10)
    assert a['G398'] == chair(8, 9)
    assert a['G399'].startswith('T8-') and a['G400'].startswith('T8-')
    kept = [g for g, c in wedding['approved'].items() if a[g] == c]
    assert len(kept) == 396 and set(wedding['approved']) - set(kept) == {'G005'}
    chair_table = {c['id']: t['id'] for t in plan['tables'] for c in t['chairs']}
    assert moves(wedding['approved'], a, chair_table) == (1, 1) == (result['tableMoves'], result['chairMoves'])
    assert result['tableMoveLowerBound'] == 1
    # Proof scope: the search covered the vacancies and met the table lower bound. One table move forces at
    # least one chair move, so (1, 1) is the minimum the objective (N+1) x table moves + chair moves allows.
    assert result['searchScope'] == 'vacancies'
    assert result['proof'] == 'The proposal attains the table lower bound and changes only those chairs.'
    assert result['tableMoves'] == result['tableMoveLowerBound'] and result['chairMoves'] >= result['tableMoves']
    access = analytics.accessibility(plan, a)
    assert access['needs']['wheelchair'] == {'met': 6, 'total': 6, 'unmet': []} and access['fulfilment'] == 1.0
    moved = [c for c in result['changes'] if c['reason'] not in ('New seating',)]
    assert [(c['guestId'], c['fromChairId'], c['toChairId']) for c in moved] == [('G005', chair(8, 1), chair(12, 10))]


def test_an_eighth_pin_makes_it_infeasible(wedding):
    plan = confirm_f112(wedding)
    next(g for g in plan['guests'] if g['id'] == 'G005')['pin'] = chair(8, 1)
    result = solve(plan, seconds=60)
    assert result['status'] == 'infeasible' and not result.get('assignments')
    # The explanation names the pins and the family rule, and offers changes verified to work.
    conflict = {x['id'] for x in result['explanation']['conflict']}
    assert 'pin:G005' in conflict and any(x.startswith('pin:') and x != 'pin:G005' for x in conflict)
    assert {'id': 'pin:G005', 'change': 'Unpin Neha Kulkarni'} in result['explanation']['alternatives']
