"""Solver timing at 40, 120 and 400 guests: a first seating and a late-confirmation repair, 30+ attempts each.

Synthetic roster (qa/fixtures/documents/guest-list.csv), 10-chair tables with 10% spare chairs, family
together rules. Each attempt uses a different seed. Writes qa/results/performance.json with p50, p95, max
and the statuses seen. Usage: python qa/bench/performance.py [attempts]
"""
import json
import math
import statistics
import sys
from pathlib import Path
from time import perf_counter

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services' / 'solver'))
from baithak.ingestion import extract  # noqa: E402
from solver import solve  # noqa: E402

ROSTER = extract((ROOT / 'qa' / 'fixtures' / 'documents' / 'guest-list.csv').read_bytes(), 'guest-list.csv')['guests']


def plan_for(size):
    guests = [dict(g, id=g['externalId'], rsvp='confirmed') for g in ROSTER[:size]]
    n_tables = math.ceil(size * 1.1 / 10)
    tables = [{'id': f'T{t}', 'name': f'Table {t}', 'xMetres': 3 + (t % 8) * 4, 'yMetres': 3 + (t // 8) * 4,
               'chairs': [{'id': f'T{t}-C{c}', 'warm': c < 2, 'wheelchair': c == 0} for c in range(10)]} for t in range(n_tables)]
    families = {}
    for g in guests:
        families.setdefault(g['family'], []).append(g['id'])
    rules = [{'type': 'together', 'guests': ids, 'mandatory': False} for ids in families.values() if len(ids) > 1]
    return {'guests': guests, 'tables': tables, 'rules': rules, 'amenities': [], 'venue': {'widthMetres': 34, 'heightMetres': 30}}


def percentile(values, q):
    values = sorted(values)
    return values[min(len(values) - 1, math.ceil(q * len(values)) - 1)]


def main(attempts=30):
    out = {'attempts': attempts, 'machine': sys.platform, 'sizes': {}}
    for size in (40, 120, 400):
        rows = {}
        for kind in ('first seating', 'repair'):
            times, statuses = [], {}
            for seed in range(attempts):
                plan = plan_for(size)
                plan['seed'] = seed
                if kind == 'repair':
                    base = solve(dict(plan, guests=[dict(g, rsvp='pending') if i >= size - 3 else g for i, g in enumerate(plan['guests'])]))
                    plan['approved'] = base['assignments']
                start = perf_counter()
                result = solve(plan)
                times.append(perf_counter() - start)
                statuses[result['status']] = statuses.get(result['status'], 0) + 1
            rows[kind] = {'p50': round(statistics.median(times), 3), 'p95': round(percentile(times, .95), 3),
                          'max': round(max(times), 3), 'statuses': statuses}
            print(size, kind, rows[kind], flush=True)
        out['sizes'][size] = rows
    (ROOT / 'qa' / 'results').mkdir(exist_ok=True)
    (ROOT / 'qa' / 'results' / 'performance.json').write_text(json.dumps(out, indent=1))
    return out


if __name__ == '__main__':
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 30)
