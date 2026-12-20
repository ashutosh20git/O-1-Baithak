"""The neighbour audit's swap counts, recomputed by brute force with qa/checker.py's legality test."""
import sys
from itertools import combinations
from pathlib import Path
from random import Random

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services' / 'solver'))
sys.path.insert(0, str(ROOT / 'qa'))
from checker import violations  # noqa: E402
from neighbors import audit  # noqa: E402


def neighbours(tables):
    near = {}
    for t in tables:
        ids = [c['id'] for c in t['chairs']]
        for i, cid in enumerate(ids):
            near[cid] = {ids[(i - 1) % len(ids)], ids[(i + 1) % len(ids)]} - {cid}
    return near


def test_swap_counts_match_a_brute_force_recount():
    compared = gains = 0
    for seed in range(12):
        rng = Random(seed)
        guests = [{'id': f'g{i}', 'name': f'g{i}', 'rsvp': 'confirmed'} for i in range(10)]
        tables = [{'id': f't{t}', 'chairs': [{'id': f't{t}c{c}'} for c in range(5)]} for t in range(2)]
        rules = [{'type': 'apart', 'guests': ['g0', 'g1']}] if seed % 2 else []
        prefs = [{'guestId': f'g{rng.randrange(10)}', 'neighborGuestId': f'g{rng.randrange(10)}', 'value': rng.choice([-2, -1, 1, 2, 3])}
                 for _ in range(14)]
        prefs = [p for p in prefs if p['guestId'] != p['neighborGuestId']]
        chairs = [c['id'] for t in tables for c in t['chairs']]
        rng.shuffle(chairs)
        seating = dict(zip([g['id'] for g in guests], chairs))
        plan = {'guests': guests, 'tables': tables, 'rules': rules, 'approved': seating, 'neighborPreferences': prefs}
        if violations(plan, seating):
            continue
        report = audit(plan)
        near = neighbours(tables)
        weight = {}
        for p in prefs:
            weight[(p['guestId'], p['neighborGuestId'])] = float(p['value'])  # the last wish for a pair wins

        def utility(g, s):
            occupant = {c: x for x, c in s.items()}
            return sum(weight.get((g, occupant[c]), 0) for c in near[s[g]] if c in occupant)
        mutual = one_sided = legal = 0
        for a, b in combinations(seating, 2):
            swapped = dict(seating, **{a: seating[b], b: seating[a]})
            if violations(plan, swapped):
                continue
            legal += 1
            ga, gb = utility(a, swapped) - utility(a, seating), utility(b, swapped) - utility(b, seating)
            if ga > 0 and gb > 0:
                mutual += 1
            elif ga > 0 or gb > 0:
                one_sided += 1
        assert (report['legalPairsChecked'], report['mutualCount'], report['oneSidedCount']) == (legal, mutual, one_sided), seed
        compared += 1
        gains += mutual + one_sided
    assert compared >= 8 and gains > 0  # the recount really ran, on seatings with something to gain
