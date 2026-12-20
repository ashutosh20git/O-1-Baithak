"""400-guest performance: the saved 30-attempt benchmark (qa/bench/performance.py) and one live run."""
import json
import sys
from pathlib import Path
from time import perf_counter

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'qa' / 'bench'))
sys.path.insert(0, str(ROOT / 'services' / 'solver'))


def test_the_saved_benchmark_covers_three_sizes_with_30_attempts():
    path = ROOT / 'qa' / 'results' / 'performance.json'
    if not path.exists():
        pytest.skip('Run python qa/bench/performance.py to produce the benchmark.')
    data = json.loads(path.read_text())
    assert data['attempts'] >= 30 and set(data['sizes']) == {'40', '120', '400'}
    for size, rows in data['sizes'].items():
        for kind, row in rows.items():
            assert sum(row['statuses'].values()) == data['attempts']
            assert set(row['statuses']) <= {'optimal', 'feasible'}, (size, kind)
    assert data['sizes']['400']['repair']['p95'] < 5 and data['sizes']['400']['first seating']['p95'] < 5


def test_a_400_guest_repair_runs_in_seconds():
    from performance import plan_for
    from solver import solve
    plan = plan_for(400)
    base = solve(dict(plan, guests=[dict(g, rsvp='pending') if i >= 397 else g for i, g in enumerate(plan['guests'])]))
    plan['approved'] = base['assignments']
    start = perf_counter()
    result = solve(plan)
    assert result['status'] == 'optimal' and perf_counter() - start < 10
