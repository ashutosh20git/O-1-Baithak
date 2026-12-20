"""The OR-Tools wedding example (Bellows and Peterson, 2012): 17 guests, 5 tables of 4.

Data only is copied (qa/fixtures/ortools-wedding.json, Apache-2.0); the example program is not run.
The reference optimum comes from our own CP-SAT model of the example's objective: maximise the summed
connection strength of guests sharing a table, everyone seated with at least one person they know.
The product gets the planner's version: couples (50) as required together rules, the close friendship
(10) as a preferred together rule, and bride or groom side (every strength-1 link) as the family.
Results go to qa/results/ortools-wedding.json.
"""
import itertools
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services' / 'solver'))
sys.path.insert(0, str(ROOT / 'qa'))
from ortools.sat.python import cp_model  # noqa: E402
from checker import violations  # noqa: E402
from solver import solve  # noqa: E402

DATA = json.loads((ROOT / 'qa' / 'fixtures' / 'ortools-wedding.json').read_text())
C, N, T, CAP = DATA['connections'], len(DATA['names']), DATA['tables'], DATA['capacity']


def score(groups):
    return sum(C[a][b] for g in groups for a, b in itertools.combinations(g, 2))


def alone(groups):
    return [DATA['names'][a] for g in groups for a in g if not any(C[a][b] > 0 for b in g if b != a)]


def reference():
    m = cp_model.CpModel()
    x = {(g, t): m.new_bool_var('') for g in range(N) for t in range(T)}
    for g in range(N):
        m.add(sum(x[g, t] for t in range(T)) == 1)
    for t in range(T):
        m.add(sum(x[g, t] for g in range(N)) <= CAP)
    together = {}
    for a, b in itertools.combinations(range(N), 2):
        if C[a][b] > 0:
            both = []
            for t in range(T):
                v = m.new_bool_var('')
                m.add_implication(v, x[a, t])
                m.add_implication(v, x[b, t])
                m.add_bool_or([~x[a, t], ~x[b, t], v])
                both.append(v)
            together[a, b] = m.new_bool_var('')
            m.add(sum(both) == together[a, b])
    for g in range(N):
        m.add(sum(v for p, v in together.items() if g in p) >= DATA['minKnown'])
    m.maximize(sum(C[a][b] * v for (a, b), v in together.items()))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = 60
    assert solver.solve(m) == cp_model.OPTIMAL
    return int(solver.objective_value), [[g for g in range(N) if solver.value(x[g, t])] for t in range(T)]


def product_plan():
    guests = [{'id': f'g{i}', 'name': n, 'rsvp': 'confirmed', 'family': 'Bride side' if '(B)' in n else 'Groom side'}
              for i, n in enumerate(DATA['names'])]
    tables = [{'id': f't{t}', 'name': f'Table {t + 1}', 'chairs': [{'id': f't{t}c{c}'} for c in range(CAP)]} for t in range(T)]
    rules = [{'type': 'together', 'guests': [f'g{a}', f'g{b}'], **({} if C[a][b] >= 50 else {'mandatory': False})}
             for a, b in itertools.combinations(range(N), 2) if C[a][b] >= 10]
    return {'guests': guests, 'tables': tables, 'rules': rules, 'amenities': []}


def test_our_solver_on_the_ortools_wedding_example():
    best, best_groups = reference()
    assert best == 276 and alone(best_groups) == []  # the example's optimum, reproduced
    plan = product_plan()
    runs = []
    for seed in range(5):
        result = solve(dict(plan, seed=seed), seconds=20)
        assert result['status'] in ('feasible', 'optimal')
        assert violations(plan, result['assignments']) == []  # couples together, capacity kept
        groups = [[int(g[1:]) for g, c in result['assignments'].items() if c.startswith(f't{t}c')] for t in range(T)]
        runs.append({'seed': seed, 'score': score(groups), 'alone': alone(groups),
                     'tables': [[DATA['names'][g] for g in grp] for grp in groups]})
    (ROOT / 'qa' / 'results').mkdir(exist_ok=True)
    (ROOT / 'qa' / 'results' / 'ortools-wedding.json').write_text(json.dumps({
        'referenceOptimum': best, 'referenceTables': [[DATA['names'][g] for g in grp] for grp in best_groups],
        'product': runs}, indent=1))
    # Every seed reaches the true optimum, and nobody sits apart from everyone they know.
    assert [r['score'] for r in runs] == [best] * len(runs)
    assert all(r['alone'] == [] for r in runs)
