"""Seeded legal local search. Never exchange a required constraint for a score."""
from collections import Counter
from itertools import product
from random import Random
from time import monotonic

from neighbors import network
from social import Profiles, randomized


def preference_key(metrics):
    """Discard floating-point noise while comparing the three priorities in order."""
    social = metrics.get('socialScore')
    return (round(metrics.get('venueFamilyScore', 0), 12),
            round(social, 12) if social is not None else -1,
            metrics.get('neighborUtility', 0))


def improve(plan, rules, assignment, deadline, profile_cache=None):
    seed = int(plan.get('seed', 42))
    rng = Random(seed)
    old = plan.get('approved', {})
    previous = {**rules.table, **plan.get('approvedChairTables', {})}
    adjacency, preferences = network(plan, rules)
    # Replacement and venue comparisons share one request-scoped matrix.
    # A changed population or tag list requires new IDF weights and thresholds.
    profiles = None
    if profile_cache is not None:
        key = tuple((g, tuple(row.get('interests', []))) for g, row in rules.guests.items())
        profiles = profile_cache.get(key)
    if profiles is None:
        profiles = Profiles(rules.guests.values())
        if profile_cache is not None:
            profile_cache.clear()
            profile_cache[key] = profiles
    families = {g: guest['family'].strip().casefold() for g, guest in rules.guests.items()
                if guest.get('family') and plan.get('groupFamilies', True)}
    family_pairs = sum(n*(n-1)//2 for n in Counter(families.values()).values())
    warm = {g for g, guest in rules.guests.items() if guest.get('warmPreferred')}
    weights = sum(abs(v) for v in preferences.values())
    evidence = profiles.possible or weights or family_pairs or warm or rules.soft
    attempts = accepted = starts = 0

    def moves(changes):
        # Only people in this proposed exchange can change movement totals.
        guests = [g for g in changes if g in old]
        return (sum(rules.table[changes[g]] != previous[old[g]] for g in guests),
                sum(changes[g] != old[g] for g in guests))

    def metrics(tid):
        members = [occupant[c['id']] for c in rules.tables[tid]['chairs'] if c['id'] in occupant]
        fit = profiles.table(members)
        family = Counter(families[g] for g in members if g in families)
        pairs = sum(n*(n-1)//2 for n in family.values())
        heating = sum(rules.chairs[draft[g]].get('warm') is True for g in members if g in warm)
        utility = sum(preferences.get((g, occupant[c]), 0) for g in members
                      for c in adjacency[draft[g]] if c in occupant) if weights else 0
        return (*fit, pairs, heating, utility)

    def evaluate():
        stats = rows.values()
        social = profiles.aggregate(stats)
        placement = 0
        if family_pairs:
            placement += sum(r[3] for r in stats) / family_pairs
        if warm:
            placement += sum(r[4] for r in stats) / len(warm)
        utility = sum(r[5] for r in stats)
        unmet = [r.get('id', r['type']) for r in rules.soft if not rules.holds(r, draft)]
        if rules.soft:
            placement += 1 - len(unmet) / len(rules.soft)
        # Keep the combined number for display. It is never the ranking criterion.
        total = placement + (social if social is not None else (-1 if profiles.possible else 0))
        if weights:
            total += utility / weights
        return dict(after=total, venueFamilyScore=placement, socialScore=social,
                    neighborUtility=utility, unmetPreferences=unmet)

    def trials():
        guests, chairs = list(draft), list(rules.chairs)
        if len(guests)*len(chairs) <= 500:
            pairs = list(product(guests, chairs))
            rng.shuffle(pairs)
            pairs.sort(key=lambda pair: -rules.guests[pair[0]].get('priority', 0))
            yield from pairs
            return
        for a, b in preferences:
            for cid in adjacency[draft[b]]:
                yield a, cid
        # Interleave random exchanges with trials for weak tables.
        for i in range(min(1500, max(250, 3*len(guests)))):
            if i % 3 or not profiles.possible:
                a = rng.choice(guests)
            else:
                weak = min(rows, key=lambda tid: (rows[tid][0] if rows[tid][0] is not None else 2))
                seated = [occupant[c['id']] for c in rules.tables[weak]['chairs'] if c['id'] in occupant]
                a = rng.choice(seated or guests)
            yield a, rng.choice(chairs)

    best, winner = None, None
    for start in range(3 if evidence and not old else 1):
        if start and monotonic() >= deadline:
            break
        starts += 1
        draft = randomized(rules, assignment, rng) if start else dict(assignment)
        occupant = {cid:g for g,cid in draft.items()}
        rows = {tid: metrics(tid) for tid in rules.tables}
        current = evaluate()
        if not start:
            before = current['after']
        if evidence:
            for a, cid in trials():
                if monotonic() >= deadline:
                    break
                ca, b = draft[a], occupant.get(cid)
                if ca == cid:
                    continue
                attempts += 1
                update = {a:cid}
                if b is not None:
                    update[b] = ca
                undo = {g: draft[g] for g in update}
                if old and moves(undo) != moves(update):
                    continue
                draft.update(update)
                if not rules.valid(draft, update):
                    draft.update(undo)
                    continue
                occupant.pop(ca)
                occupant.update({seat:g for g,seat in update.items()})
                saved = {t: rows[t] for t in (rules.table[ca],rules.table[cid])}
                for t in saved:
                    rows[t] = metrics(t)
                candidate = evaluate()
                if preference_key(candidate) > preference_key(current):
                    current = candidate
                    accepted += 1
                else:
                    draft.update(undo)
                    occupant.pop(cid)
                    occupant.update({seat:g for g,seat in undo.items()})
                    rows.update(saved)
        if best is None or preference_key(current) > preference_key(best):
            best, winner = current, draft
    assignment.update(winner)
    return dict(seed=seed, starts=starts, attempts=attempts, accepted=accepted,
                profileCoverage=len(profiles.index) / len(rules.guests),
                before=before, **best)
