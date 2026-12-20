"""120 small random plans solved by the product and by brute force over every seating.

Brute force enumerates every assignment of confirmed guests to chairs and keeps those qa/checker.py
accepts. The solver must agree on feasibility, return a seating the checker accepts, and in repairs reach
the true minimum of (table moves, chair moves), which is what (N+1) x table moves + chair moves orders.
Results are written to qa/results/exhaustive.json.
"""
import json
import sys
from itertools import permutations
from pathlib import Path
from random import Random

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services' / 'solver'))
sys.path.insert(0, str(ROOT / 'qa'))
from checker import moves, violations  # noqa: E402
from solver import solve  # noqa: E402

CASES = 120


def make(seed):
    rng = Random(seed)
    n_tables = rng.choice([2, 3])
    tables = [{'id': f't{t}', 'name': f'T{t}', 'precedence': rng.randint(1, 3), 'headTable': t == 0,
               'chairs': [{'id': f't{t}c{c}'} for c in range(rng.choice([2, 3]))]} for t in range(n_tables)]
    chairs = [c for t in tables for c in t['chairs']]
    n = rng.randint(3, min(5, len(chairs)))
    guests = [{'id': f'g{i}', 'name': f'g{i}', 'rsvp': 'confirmed'} for i in range(n)]
    if rng.random() < .3:
        guests.append({'id': 'gx', 'name': 'gx', 'rsvp': 'declined'})
    ids = [g['id'] for g in guests if g['rsvp'] == 'confirmed']
    for c in chairs:
        if rng.random() < .3:
            c['warm'] = True
        if rng.random() < .25:
            c['wheelchair'] = True
    for g in guests[:n]:
        if rng.random() < .15:
            g['warmRequired'] = True
        if rng.random() < .1:
            g['wheelchair'] = True
    if rng.random() < .2:
        guests[0]['pin'] = rng.choice(chairs)['id']
    rules = []
    for _ in range(rng.randint(0, 3)):
        kind = rng.choice(['together', 'apart', 'fixed_table', 'separate', 'head_table', 'distribution', 'precedence'])
        a, b = rng.sample(ids, 2)
        rule = {'type': kind, 'guests': [a, b]}
        if kind == 'fixed_table':
            rule = {'type': kind, 'guests': [a], 'tableId': rng.choice(tables)['id']}
        elif kind == 'separate':
            rule = {'type': kind, 'guests': [a], 'others': [b]}
        elif kind == 'head_table':
            rule = {'type': kind, 'guests': [a]}
        elif kind == 'distribution':
            rule['tableIds'] = [t['id'] for t in rng.sample(tables, 2)]
        if not (kind == 'apart' and any(r['type'] == 'together' and set(r['guests']) == {a, b} for r in rules)):
            rules.append(rule)
    plan = {'guests': guests, 'tables': tables, 'rules': rules, 'amenities': [], 'seed': seed, 'explain': False}
    return plan, ids, [c['id'] for c in chairs]


def brute(plan, ids, chairs):
    return [dict(zip(ids, seats)) for seats in permutations(chairs, len(ids))
            if not violations(plan, dict(zip(ids, seats)))]


def test_the_solver_agrees_with_brute_force_on_120_plans():
    report = {'cases': 0, 'feasible': 0, 'infeasible': 0, 'repairs': 0, 'disagreements': [], 'ruleTypes': {}}
    for seed in range(CASES):
        plan, ids, chairs = make(seed)
        for r in plan['rules']:
            report['ruleTypes'][r['type']] = report['ruleTypes'].get(r['type'], 0) + 1
        valid = brute(plan, ids, chairs)
        # Half the cases are repairs: start from a valid seating, then one confirmed guest changes a need.
        if valid and seed % 2:
            plan['approved'] = valid[len(valid) // 2]
            plan['guests'][Random(seed).randrange(len(ids))]['warmRequired'] = True
            valid = brute(plan, ids, chairs)
            report['repairs'] += 1
        result = solve(plan, seconds=10)
        report['cases'] += 1
        problem = None
        if not valid:
            report['infeasible'] += 1
            if result['status'] != 'infeasible':
                problem = f"brute force finds no seating; solver said {result['status']}"
        else:
            report['feasible'] += 1
            if result['status'] not in ('feasible', 'optimal'):
                problem = f"brute force finds {len(valid)} seatings; solver said {result['status']}: {result.get('messages')}"
            elif violations(plan, result['assignments']):
                problem = f"checker rejects the solver's seating: {violations(plan, result['assignments'])}"
            elif plan.get('approved'):
                chair_table = {c['id']: t['id'] for t in plan['tables'] for c in t['chairs']}
                best = min(moves(plan['approved'], v, chair_table) for v in valid)
                got = moves(plan['approved'], result['assignments'], chair_table)
                if result['status'] != 'optimal' or got != best:
                    problem = f"moves {got} with status {result['status']}; true minimum {best}"
        if problem:
            report['disagreements'].append({'seed': seed, 'problem': problem})
    (ROOT / 'qa' / 'results').mkdir(exist_ok=True)
    (ROOT / 'qa' / 'results' / 'exhaustive.json').write_text(json.dumps(report, indent=1))
    assert report['cases'] == CASES and report['feasible'] >= 40 and report['infeasible'] >= 10 and report['repairs'] >= 20
    assert len(report['ruleTypes']) == 7
    assert report['disagreements'] == []
