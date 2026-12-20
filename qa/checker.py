"""An independent hard-rule checker for solver results. Test harness only, never product code.

Written from the rule definitions, not from services/solver/seating_rules.py, so a shared bug in the
solver's own audit cannot hide here. It returns every broken requirement as text; empty means valid.
"""
from collections import Counter
from math import ceil, hypot


def violations(plan, assignments):
    out = []
    guests = {g['id']: g for g in plan['guests']}
    confirmed = {gid for gid, g in guests.items() if g.get('rsvp', 'confirmed') == 'confirmed'}
    chair_table, chairs = {}, {}
    for t in plan['tables']:
        for c in t.get('chairs', []):
            chair_table[c['id']] = t['id']
            chairs[c['id']] = c
    tables = {t['id']: t for t in plan['tables']}

    # Everyone confirmed has exactly one existing chair; nobody else is seated; no chair is shared.
    if set(assignments) != confirmed:
        missing, extra = confirmed - set(assignments), set(assignments) - confirmed
        if missing:
            out.append(f'unseated confirmed guests: {sorted(missing)}')
        if extra:
            out.append(f'seated guests who are not confirmed: {sorted(extra)}')
    for gid, cid in assignments.items():
        if cid not in chairs:
            out.append(f'{gid} is on a chair that does not exist: {cid}')
    for cid, n in Counter(assignments.values()).items():
        if n > 1:
            out.append(f'{n} guests share chair {cid}')

    def table_of(gid):
        return chair_table.get(assignments.get(gid))

    # Chair needs and pins.
    for gid in confirmed & set(assignments):
        g, c = guests[gid], chairs.get(assignments[gid], {})
        if g.get('pin') and assignments[gid] != g['pin']:
            out.append(f'{gid} left their pinned chair {g["pin"]}')
        if g.get('warmRequired') and c.get('warm') is not True:
            out.append(f'{gid} needs warmth but sits on {assignments[gid]}')
        if g.get('wheelchair') and c.get('wheelchair') is not True:
            out.append(f'{gid} needs a wheelchair space but sits on {assignments[gid]}')

    # The nine rule types, mandatory ones only, over confirmed guests.
    for i, rule in enumerate(plan.get('rules', [])):
        if rule.get('mandatory', True) is False:
            continue
        name = rule.get('id') or f'rule {i + 1} ({rule["type"]})'
        kind = rule['type']
        members = [g for g in rule.get('guests', []) if g in confirmed]
        if kind == 'role':
            members = members or [g for g in confirmed if (guests[g].get('role') or '').casefold() == rule['role'].casefold()]
        seated = [table_of(g) for g in members]
        if kind == 'together' and len(set(seated)) > 1:
            out.append(f'{name}: together guests are at {sorted(set(seated))}')
        elif kind == 'apart' and len(members) == 2 and seated[0] == seated[1]:
            out.append(f'{name}: apart guests share {seated[0]}')
        elif kind == 'separate':
            others = {table_of(g) for g in rule.get('others', []) if g in confirmed}
            if set(seated) & others:
                out.append(f'{name}: the two groups meet at {sorted(set(seated) & others)}')
        elif kind == 'fixed_table' and any(t != rule['tableId'] for t in seated):
            out.append(f'{name}: not all at {rule["tableId"]}')
        elif kind == 'head_table':
            allowed = {rule['tableId']} if rule.get('tableId') else {t for t, row in tables.items() if row.get('headTable')}
            if any(t not in allowed for t in seated):
                out.append(f'{name}: not all at the head table')
        elif kind in ('distribution', 'role'):
            allowed = set(rule['tableIds'])
            if any(t not in allowed for t in seated):
                out.append(f'{name}: someone is outside the chosen tables')
            if kind == 'distribution' and seated and max(Counter(seated).values()) > ceil(len(seated) / len(allowed)):
                out.append(f'{name}: uneven spread {dict(Counter(seated))}')
        elif kind == 'proximity':
            a = next(x for x in plan.get('amenities', []) if x['id'] == rule['amenityId'])
            limit = rule.get('distanceMetres')
            if limit is None:
                continue  # an unmeasured preference cannot be mandatory
            for g, t in zip(members, seated):
                d = hypot(tables[t].get('xMetres', 0) - a.get('xMetres', 0), tables[t].get('yMetres', 0) - a.get('yMetres', 0))
                if (rule['direction'] == 'near' and d > limit) or (rule['direction'] == 'far' and d < limit):
                    out.append(f'{name}: {g} is {d:.1f} m from {a["id"]}')
        elif kind == 'precedence':
            order = [i for i, t in enumerate(plan['tables'])]
            rank = {t['id']: t.get('precedence', i + 1) for i, t in zip(order, plan['tables'])}
            ranks = [rank[t] for t in seated]
            if any(a > b for a, b in zip(ranks, ranks[1:])):
                out.append(f'{name}: order broken {ranks}')
    return out


def moves(approved, assignments, chair_table):
    """(table moves, chair moves) for guests who were seated before."""
    table = sum(1 for g, c in assignments.items() if g in approved and chair_table[approved[g]] != chair_table[c])
    chair = sum(1 for g, c in assignments.items() if g in approved and approved[g] != c)
    return table, chair


def social(tables, similarity, threshold, indexed):
    """0.6 x lowest guest fit + 0.4 x mean table cohesion - isolated share, from a similarity function."""
    fits, cohesion, isolated = [], [], 0
    match = lambda v: v > 0 and v >= threshold  # noqa: E731  a match needs shared evidence, even when the threshold is 0
    for members in tables.values():
        usable = [g for g in members if g in indexed]
        table_fits = []
        for g in usable:
            others = [similarity(g, o) for o in usable if o != g]
            if others:
                table_fits.append(sum(others) / len(others))
            if not any(match(v) for v in others):
                isolated += any(match(similarity(g, o)) for o in indexed if o != g)
        if table_fits:
            fits.append(min(table_fits))
            cohesion.append(sum(table_fits) / len(table_fits))
    if not fits:
        return None
    return .6 * min(fits) + .4 * sum(cohesion) / len(cohesion) - isolated / len(indexed)
