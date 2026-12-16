"""Population-calibrated interest evidence, reusable across candidate repairs."""
from collections import Counter, defaultdict
from math import log
from random import Random

import numpy as np

from seating_rules import SeatingRules


class Profiles:
    def __init__(self, guests):
        self.tags = {g['id']: {tag.strip().casefold() for tag in g.get('interests', []) if tag.strip()}
                     for g in guests}
        self.index = {g: i for i, g in enumerate(g for g in self.tags if self.tags[g])}
        self.threshold = None
        self.possible = set()
        n = len(self.index)
        if n < 2:
            return
        # Index by tag so sparse profiles do not allocate a guest-by-vocabulary grid.
        postings = defaultdict(list)
        for g, i in self.index.items():
            for tag in sorted(self.tags[g]):
                postings[tag].append(i)
        matrix = np.zeros((n, n), dtype=np.float64)
        for ids in postings.values():
            weight = log((1+n)/(1+len(ids))) + 1
            matrix[np.ix_(ids, ids)] += weight * weight
        norm = np.sqrt(matrix.diagonal())
        matrix /= norm[:, None]
        matrix /= norm[None, :]
        np.fill_diagonal(matrix, 0)
        pairs = np.concatenate([matrix[i, i+1:] for i in range(n-1)])
        p70, p90 = np.percentile(pairs, [70, 90], overwrite_input=True)
        scale = .6 / p90 if p90 else 1
        matrix *= scale
        np.minimum(matrix, 1, out=matrix)
        self.threshold = float(min(1, p70 * scale))
        self.similarity = matrix
        self.possible = {g for g, i in self.index.items() if self.qualifies(matrix[i].max())}

    def qualifies(self, value):
        return value > 0 and self.threshold is not None and value >= self.threshold

    def pair(self, a, b):
        return float(self.similarity[self.index[a], self.index[b]])

    def table(self, members, evidence=None):
        usable = [g for g in members if g in self.index]
        fits, isolated = [], 0
        for g in usable:
            scores = [(self.pair(g, other), other) for other in usable if other != g]
            fit = sum(v for v, _ in scores) / len(scores) if scores else None
            if fit is not None:
                fits.append(fit)
            best, mate = max(scores, default=(0, None))
            if len(self.index) < 2:
                status = 'insufficient_evidence'
            elif self.qualifies(best):
                status = 'connected'
            elif g in self.possible:
                status = 'possible_match_elsewhere'
                isolated += 1
            else:
                status = 'no_qualifying_match_in_data'
            if evidence is not None:
                evidence[g] = dict(status=status, fit=fit, closestGuestId=mate, closestFit=best if mate else None,
                                   sharedTags=sorted(self.tags[g] & self.tags[mate]) if mate else [])
        return (min(fits) if fits else None, sum(fits)/len(fits) if fits else None, isolated)

    def aggregate(self, stats):
        usable = [row for row in stats if row[0] is not None]
        if not usable:
            return None
        return (.6 * min(row[0] for row in usable) + .4 * sum(row[1] for row in usable)/len(usable)
                - sum(row[2] for row in stats)/len(self.index))


def randomized(rules, assignment, rng):
    """A seeded legal shuffle, not a claim of uniform sampling."""
    draft = dict(assignment)
    guests = list(draft)
    chairs = list(rules.chairs)
    if not guests or not chairs:
        return draft
    occupants = {cid: g for g, cid in draft.items()}
    for _ in range(min(3000, 5*len(guests))):
        g, cid = rng.choice(guests), rng.choice(chairs)
        other, before = occupants.get(cid), draft[g]
        if before == cid:
            continue
        changes = {g: cid}
        if other is not None:
            changes[other] = before
        original = {guest: draft[guest] for guest in changes}
        draft.update(changes)
        if rules.valid(draft, changes):
            occupants.pop(before)
            occupants.update({c: p for p, c in changes.items()})
        else:
            draft.update(original)
    return draft


def _card(tid, members, profiles):
    counts = Counter(t for g in members for t in profiles.tags[g])
    shared = sorted(t for t, n in counts.items() if n > 1)
    if not shared:
        return dict(tableId=tid, sharedTags=[], guestIds=[], evidence=False,
                    topic='What is a celebration you remember fondly?')
    tag = max(shared, key=counts.get)
    return dict(tableId=tid, sharedTags=[tag], guestIds=[g for g in members if tag in profiles.tags[g]],
                evidence=True, topic=f'What got you interested in {tag}?')


def score(plan, assignments=None):
    rules = SeatingRules(plan)
    assignment = assignments if assignments is not None else plan.get('approved', {})
    profiles = Profiles(rules.guests.values())
    # Return one row of the matrix using the same calibration as the table evidence.
    # The client already has both profiles and can show the tags they share.
    guest = plan.get('compareGuestId', next(iter(profiles.index), next(iter(rules.guests), None)))
    if guest is not None and guest not in rules.guests:
        raise ValueError('Choose a confirmed guest to compare.')
    pairs = {other: profiles.pair(guest, other) if guest in profiles.index and other in profiles.index else None
             for other in rules.guests if other != guest}
    seed = int(plan.get('seed', 42))
    def groups(seats):
        result = {tid: [] for tid in rules.tables}
        for gid, cid in seats.items():
            if gid in rules.guests and cid in rules.table:
                result[rules.table[cid]].append(gid)
        return result
    fits = {g: dict(status='unseated' if g in profiles.index else 'insufficient_evidence',
                    fit=None, closestGuestId=None, closestFit=None, sharedTags=[]) for g in rules.guests}
    tables = groups(assignment)
    stats = {tid: profiles.table(members, fits) for tid, members in tables.items()}
    baseline = None
    if rules.valid(assignment) and len(profiles.index) > 1:
        sample = randomized(rules, assignment, Random(seed))
        value = profiles.aggregate([profiles.table(members) for members in groups(sample).values()])
        baseline = dict(seed=seed, socialScore=value, method='Seeded legal chair exchanges')
    isolated = [g for g, f in fits.items() if f['status'] in ('possible_match_elsewhere', 'no_qualifying_match_in_data')]
    return dict(guestFit=fits, tableCohesion={tid: row[1] for tid, row in stats.items()},
                compatibility=dict(guestId=guest, pairs=pairs),
                lowestFit=min((s[0] for s in stats.values() if s[0] is not None), default=None),
                socialScore=profiles.aggregate(stats.values()), isolationThreshold=profiles.threshold,
                profileCoverage=len(profiles.index)/len(fits) if fits else 0, isolatedGuestIds=isolated,
                baseline=baseline, cards=[_card(t, m, profiles) for t, m in tables.items()],
                notice='Scores use supplied interest tags. Missing evidence remains unknown.')
