"""The social score is 0.6 x lowest guest fit + 0.4 x mean table cohesion - isolated share.

qa/checker.py recomputes it from the pair similarities alone; it never calls Profiles.table or aggregate.
"""
import sys
from pathlib import Path
from random import Random

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services' / 'solver'))
sys.path.insert(0, str(ROOT / 'qa'))
from checker import social  # noqa: E402
from social import Profiles, score  # noqa: E402

TAGS = ['cricket', 'music', 'cooking', 'travel', 'films', 'chess', 'dance', 'books', 'yoga', 'garba']


def test_the_formula_matches_an_independent_recomputation():
    for seed in range(25):
        rng = Random(seed)
        guests = [{'id': f'g{i}', 'interests': rng.sample(TAGS, rng.randint(0, 3))} for i in range(30)]
        profiles = Profiles(guests)
        tables = {t: [f'g{i}' for i in range(t * 6, t * 6 + 6)] for t in range(5)}
        theirs = profiles.aggregate([profiles.table(members) for members in tables.values()])
        mine = social(tables, profiles.pair, profiles.threshold, set(profiles.index))
        assert (theirs is None) == (mine is None)
        if mine is not None:
            assert abs(theirs - mine) < 1e-12, seed


def test_the_weights_are_exactly_point_six_and_point_four():
    # Two tables, no one isolated: (lowest fit, mean cohesion) recovered from the published score.
    guests = [{'id': f'g{i}', 'interests': tags} for i, tags in
              enumerate([['a', 'b'], ['a', 'b'], ['a', 'c'], ['c', 'd'], ['c', 'd'], ['d', 'a']])]
    profiles = Profiles(guests)
    rows = [profiles.table(m) for m in (['g0', 'g1', 'g2'], ['g3', 'g4', 'g5'])]
    lowest = min(r[0] for r in rows)
    mean = sum(r[1] for r in rows) / 2
    isolated = sum(r[2] for r in rows) / len(profiles.index)
    assert profiles.aggregate(rows) == .6 * lowest + .4 * mean - isolated


def test_the_api_reports_the_same_number():
    rng = Random(7)
    guests = [{'id': f'g{i}', 'rsvp': 'confirmed', 'interests': rng.sample(TAGS, 2)} for i in range(12)]
    tables = [{'id': f't{t}', 'chairs': [{'id': f't{t}c{c}'} for c in range(6)]} for t in range(2)]
    approved = {f'g{i}': f't{i // 6}c{i % 6}' for i in range(12)}
    result = score({'guests': guests, 'tables': tables, 'approved': approved})
    profiles = Profiles(guests)
    mine = social({t['id']: [g for g, c in approved.items() if c.startswith(t['id'] + 'c')] for t in tables},
                  profiles.pair, profiles.threshold, set(profiles.index))
    assert abs(result['socialScore'] - mine) < 1e-12
