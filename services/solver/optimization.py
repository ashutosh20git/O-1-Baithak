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


def rank(metrics):
    """The search's own order: fewer guests seated away from everyone they know, then the three priorities."""
    return (-metrics.get('aloneGuests', 0), *preference_key(metrics))


def together_groups(rules):
    """Guests bound by required together rules, as groups that must move as one."""
    parent = {}

    def root(g):
        while parent.setdefault(g, g) != g:
            parent[g] = parent[parent[g]]
            g = parent[g]
        return g
    for rule in rules.hard:
        if rule['type'] == 'together':
            members = [g for g in rule['guests'] if g in rules.guests]
            for other in members[1:]:
                parent[root(other)] = root(members[0])
    groups = {}
    for g in parent:
        groups.setdefault(root(g), []).append(g)
    return [sorted(m) for m in groups.values() if len(m) > 1]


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
    # Who each guest knows: their family and anyone a together rule seats them with.
    knows = {g: set() for g in rules.guests}
    by_family = {}
    for g, f in families.items():
        by_family.setdefault(f, []).append(g)
    for members in by_family.values():
        for g in members:
            knows[g].update(m for m in members if m != g)
    for rule in [*rules.hard, *rules.soft]:
        if rule['type'] == 'together':
            members = [g for g in rule.get('guests', []) if g in knows]
            for g in members:
                knows[g].update(m for m in members if m != g)
    # Neighbour wishes stay the lowest priority, so they do not count as knowing someone.
    groups = together_groups(rules)
    weights = sum(abs(v) for v in preferences.values())
    evidence = profiles.possible or weights or family_pairs or warm or rules.soft or any(knows.values())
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
        here = set(members)
        alone = sum(1 for g in members if knows[g] and not knows[g] & here)
        return (*fit, pairs, heating, utility, alone)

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
                    neighborUtility=utility, unmetPreferences=unmet, aloneGuests=sum(r[6] for r in stats))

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
        def attempt(update):
            """Apply a set of chair changes if it is legal, keeps movement and ranks higher; else undo it."""
            nonlocal current, accepted, attempts
            attempts += 1
            undo = {g: draft[g] for g in update}
            if old and moves(undo) != moves(update):
                return False
            draft.update(update)
            if not rules.valid(draft, update):
                draft.update(undo)
                return False
            for g, seat in undo.items():
                if occupant.get(seat) == g:
                    occupant.pop(seat)
            occupant.update({seat: g for g, seat in update.items()})
            touched = {rules.table[c] for c in (*undo.values(), *update.values())}
            saved = {t: rows[t] for t in touched}
            for t in touched:
                rows[t] = metrics(t)
            candidate = evaluate()
            if rank(candidate) > rank(current):
                current = candidate
                accepted += 1
                return True
            draft.update(undo)
            for g, seat in update.items():
                if occupant.get(seat) == g:
                    occupant.pop(seat)
            occupant.update({seat: g for g, seat in undo.items()})
            rows.update(saved)
            return False

        def clusters():
            """Units that move as one: guests at a table connected by who knows whom. A required
            together-group is always inside one of these, so it is never split."""
            for tid, table in rules.tables.items():
                seated = {occupant[c['id']] for c in table['chairs'] if c['id'] in occupant}
                seen = set()
                for g in sorted(seated):
                    if g in seen or not knows[g] & seated:
                        continue
                    unit, todo = [], [g]
                    while todo:
                        x = todo.pop()
                        if x not in seen:
                            seen.add(x)
                            unit.append(x)
                            todo.extend(knows[x] & seated - seen)
                    if 1 < len(unit) < len(seated):
                        yield sorted(unit)

        def group_moves():
            """Move a whole unit to another table, into free chairs or swapping with others there."""
            moved = False
            in_group = {g for members in groups for g in members}
            units = list(clusters())
            units += [m for m in groups if m not in units]
            for members in units:
                if monotonic() >= deadline:
                    break
                if not all(g in draft for g in members):
                    continue
                home = {rules.table[draft[g]] for g in members}
                if len(home) != 1:
                    continue
                vacated = [draft[g] for g in members]
                friends = set().union(*(knows[g] for g in members)) - set(members)
                for tid in rules.tables:
                    if tid in home:
                        continue
                    chairs = [c['id'] for c in rules.tables[tid]['chairs']]
                    free = [c for c in chairs if c not in occupant]
                    # Only tables where the move can help: room for the whole unit, someone it knows,
                    # or a guest sitting apart from everyone they know, who could take the unit's chairs.
                    seated = {occupant[c] for c in chairs if c in occupant}
                    if (len(free) < len(members) and not seated & friends
                            and not any(knows[x] and not knows[x] & seated for x in seated)):
                        continue
                    taken = [c for c in chairs if c in occupant and occupant[c] not in in_group
                             and not rules.guests[occupant[c]].get('pin')]
                    # Prefer displacing guests who know nobody at that table.
                    taken.sort(key=lambda c: bool(knows[occupant[c]] & {occupant.get(x) for x in chairs}))
                    targets = (free + taken)[:len(members)]
                    if len(targets) < len(members):
                        continue
                    update = dict(zip(members, targets))
                    displaced = [occupant[c] for c in targets if c in occupant]
                    update.update(zip(displaced, vacated))
                    if attempt(update):
                        moved = True
                        vacated = [draft[g] for g in members]
                        break
            return moved

        if evidence:
            for round_ in range(4):
                for a, cid in trials():
                    if monotonic() >= deadline:
                        break
                    ca, b = draft[a], occupant.get(cid)
                    if ca == cid:
                        continue
                    update = {a: cid}
                    if b is not None:
                        update[b] = ca
                    attempt(update)
                if not groups or monotonic() >= deadline or not group_moves():
                    break
        if best is None or rank(current) > rank(best):
            best, winner = current, draft
    assignment.update(winner)
    return dict(seed=seed, starts=starts, attempts=attempts, accepted=accepted,
                profileCoverage=len(profiles.index) / len(rules.guests),
                before=before, **best)
