"""Room and guest facts turned into what the solver already enforces, before it runs.

- Whole-table lock: a locked table keeps its occupants in their chairs and takes nobody new.
- Heaters and zones: chairs within a working heater's radius, or inside a warm zone, count as warm unless the
  planner marked them not warm; chairs inside a draughty zone are draughty. Geometry matches the 2D and 3D
  views (apps/web/components/venue-model.mjs), so coverage is the same everywhere.
- Highchairs: once any table declares highchair spaces, a guest who needs a highchair needs such a space.
- Age rules: an infant never sits in a draught; a child or infant sits at their guardian's table and, where
  chairs allow, beside them. A missing guardian is taken from an adult of the same family and reported.
- Age predicates: a rule may select guests by age ("who": {"ageBelow": 13}) instead of listing them.
- VIP: a VIP's stated wish becomes a preference; without one, a preference for the best-ranked tables.
Nothing here outranks a mandatory rule; generated rules carry ids starting with "care:" and are reported.
"""
import copy
import math
from collections import defaultdict

HEATER_RADIUS = 3.0
SEAT_GAP = .28


def _dimensions(shape, count):
    size = max(1.6, count * .18)
    return {'row': (count * .58, .5), 'banquet': (max(4, math.ceil(count / 2) * .65), 1),
            'rectangle': (max(2.4, count * .3), 1.2)}.get(shape, (size, size))


def _seat(shape, w, h, n, i):
    if shape == 'row':
        return (i + .5) * w / n - w / 2, 0
    if shape == 'round':
        return math.sin(i * 2 * math.pi / n) * (w / 2 + SEAT_GAP), -math.cos(i * 2 * math.pi / n) * (h / 2 + SEAT_GAP)
    top = math.ceil(n / 2) if shape == 'banquet' else math.ceil(n * w / (2 * w + 2 * h))
    right = math.ceil(n / 2) - top
    if i < top:
        return (i + .5) * w / top - w / 2, -h / 2 - SEAT_GAP
    if i < top + right:
        return w / 2 + SEAT_GAP, (i - top + .5) * h / right - h / 2
    bottom = min(top, n - top - right)
    if i < top + right + bottom:
        return w / 2 - (i - top - right + .5) * w / bottom, h / 2 + SEAT_GAP
    return -w / 2 - SEAT_GAP, h / 2 - (i - top - right - bottom + .5) * h / (n - top - right - bottom)


def chair_positions(plan):
    """Absolute chair positions in metres, the same as the floor plan draws them."""
    width = (plan.get('venue') or {}).get('widthMetres') or 30
    cols = max(1, math.floor(width / 3.2))
    out = {}
    for index, t in enumerate(plan.get('tables', [])):
        chairs = t.get('chairs', [])
        if not chairs:
            continue
        shape = t.get('shape') or 'round'
        dw, dh = _dimensions(shape, len(chairs))
        w = t.get('widthMetres') or dw
        h = w if shape in ('round', 'square') else (t.get('heightMetres') or dh)
        x = t.get('xMetres') if t.get('xMetres') is not None else (index % cols + .5) * 3.2
        y = t.get('yMetres') if t.get('yMetres') is not None else (index // cols + .5) * 3.2
        rad = (t.get('rotation') or 0) * math.pi / 180
        cos, sin = math.cos(rad), math.sin(rad)
        for i, c in enumerate(chairs):
            u, v = _seat(shape, w, h, len(chairs), i)
            u = c.get('localXMetres', u)
            v = c.get('localYMetres', v)
            out[c['id']] = (x + u * cos - v * sin, y + u * sin + v * cos)
    return out


def _inside(zone, point):
    rad = (zone.get('rotation') or 0) * math.pi / 180
    x, y = point[0] - zone.get('xMetres', 0), point[1] - zone.get('yMetres', 0)
    w, h = zone.get('widthMetres') or 2, zone.get('heightMetres') or 1
    return abs(x * math.cos(rad) + y * math.sin(rad)) <= w / 2 and abs(y * math.cos(rad) - x * math.sin(rad)) <= h / 2


def adjacent(table, a, b):
    ids = [c['id'] for c in table.get('chairs', [])]
    if a not in ids or b not in ids:
        return False
    d = abs(ids.index(a) - ids.index(b))
    return d == 1 or (table.get('topology') != 'path' and table.get('shape') != 'row' and d == len(ids) - 1)


def prepare(plan):
    """A copy of the plan with care facts applied, and notes saying what was derived."""
    plan = copy.deepcopy(plan)
    notes = {'warmChairs': 0, 'draughtyChairs': 0, 'lockedTables': [], 'highchairSpaces': 0,
             'guardians': [], 'inferredGuardians': [], 'vip': [], 'ageRules': [], 'warnings': []}
    guests = {g['id']: g for g in plan.get('guests', [])}
    confirmed = {gid for gid, g in guests.items() if g.get('rsvp', 'confirmed') == 'confirmed'}
    tables = plan.get('tables', [])
    amenities = plan.get('amenities', [])
    rules = plan.setdefault('rules', [])

    # Heaters and zones.
    positions = chair_positions(plan)
    heaters = [a for a in amenities if a.get('type') == 'heater' and a.get('working', True) is not False
               and a.get('xMetres') is not None and a.get('yMetres') is not None]
    warm_zones = [a for a in amenities if a.get('type') == 'warm_zone']
    cold_zones = [a for a in amenities if a.get('type') == 'draughty_zone']
    for t in tables:
        for c in t.get('chairs', []):
            point = positions.get(c['id'])
            if point is None:
                continue
            source = next((a['id'] for a in heaters
                           if math.hypot(point[0] - a['xMetres'], point[1] - a['yMetres']) <= (a.get('radiusMetres') or HEATER_RADIUS)), None)
            source = source or next((a['id'] for a in warm_zones if _inside(a, point)), None)
            if source and c.get('warm') is None:  # an explicit "not warm" from the planner stands
                c['warm'] = True
                c['warmSource'] = source
                notes['warmChairs'] += 1
            if any(_inside(a, point) for a in cold_zones):
                c['draught'] = True
                notes['draughtyChairs'] += 1

    # Highchair spaces.
    for t in tables:
        spaces = t.get('highchairSpaces')
        if isinstance(spaces, int) and spaces > 0:
            for c in t.get('chairs', [])[:spaces]:
                c['highchair'] = True
    spaces = sum(c.get('highchair') is True for t in tables for c in t.get('chairs', []))
    notes['highchairSpaces'] = spaces
    if spaces:
        for g in guests.values():
            if g.get('highchair'):
                g['highchairRequired'] = True

    # Whole-table locks: occupants keep their chairs; empty chairs stay empty.
    seated = plan.get('assignments') or plan.get('approved') or {}
    for t in tables:
        if t.get('locked') is not True:
            continue
        chair_ids = {c['id'] for c in t.get('chairs', [])}
        kept = [gid for gid, cid in seated.items() if cid in chair_ids and gid in confirmed]
        for gid in kept:
            if guests[gid].get('pin') not in (None, seated[gid]):
                raise ValueError(f"{guests[gid].get('name', gid)} is pinned elsewhere but sits at locked {t.get('name', t['id'])}.")
            guests[gid]['pin'] = seated[gid]
        for c in t.get('chairs', []):
            c['locked'] = True
        notes['lockedTables'].append({'tableId': t['id'], 'keeps': kept})

    # Rules that select guests by age.
    for rule in rules:
        who = rule.get('who')
        if not isinstance(who, dict):
            continue
        below, least, types = who.get('ageBelow'), who.get('ageAtLeast'), who.get('types')
        chosen = []
        for gid, g in guests.items():
            age = g.get('age')
            ok = True
            if below is not None:
                ok = ok and ((isinstance(age, (int, float)) and age < below) or (age is None and g.get('type') in ('infant', 'child') and below <= 18))
            if least is not None:
                ok = ok and isinstance(age, (int, float)) and age >= least
            if types:
                ok = ok and g.get('type') in types
            if ok:
                chosen.append(gid)
        rule['guests'] = list(dict.fromkeys(rule.get('guests', []) + chosen))
        notes['ageRules'].append({'rule': rule.get('id') or rule.get('text') or rule.get('type'), 'guests': len(chosen)})

    # Guardians: a child sits at a guardian's table.
    chair_table = {c['id']: t['id'] for t in tables for c in t.get('chairs', [])}
    by_family = defaultdict(list)
    for gid in confirmed:
        g = guests[gid]
        if g.get('family') and g.get('type', 'adult') == 'adult':
            by_family[g['family']].append(gid)
    for gid in confirmed:
        g = guests[gid]
        if g.get('type') not in ('child', 'infant'):
            continue
        guardian = g.get('guardian')
        if guardian and guardian not in confirmed:
            notes['warnings'].append(f"{g.get('name', gid)}’s guardian is not confirmed; choose another adult.")
            guardian = None
        if not guardian:
            # Prefer an adult already at the child's table (an approved chart stays valid), then a parent.
            here = chair_table.get(g.get('pin') or seated.get(gid))
            adults = sorted(by_family.get(g.get('family'), []),
                            key=lambda a: (here is None or chair_table.get(guests[a].get('pin') or seated.get(a)) != here,
                                           not any(w in (guests[a].get('relation') or '').lower() for w in ('parent', 'mother', 'father')), a))
            if not adults:
                notes['warnings'].append(f"{g.get('name', gid)} has no confirmed adult in their family to sit with.")
                continue
            guardian = adults[0]
            notes['inferredGuardians'].append({'child': gid, 'guardian': guardian})
        g['guardianResolved'] = guardian
        rules.append({'id': f'care:guardian:{gid}', 'type': 'together', 'guests': [guardian, gid], 'mandatory': True,
                      'text': f"{g.get('name', gid)} sits with {guests[guardian].get('name', guardian)}"})
        notes['guardians'].append({'child': gid, 'guardian': guardian})

    # VIP preferences.
    ranked = sorted(tables, key=lambda t: (t.get('precedence', math.inf) if isinstance(t.get('precedence'), (int, float)) else math.inf,
                                           not t.get('headTable')))
    front = [t['id'] for t in ranked[:max(1, math.ceil(len(ranked) / 4))]]
    for gid in sorted(confirmed):
        g = guests[gid]
        if not g.get('vip'):
            continue
        wish = g.get('prefers') if isinstance(g.get('prefers'), dict) else {}
        if wish.get('amenityId') and any(a['id'] == wish['amenityId'] for a in amenities):
            rule = {'type': 'proximity', 'guests': [gid], 'amenityId': wish['amenityId'],
                    'direction': 'far' if wish.get('direction') == 'far' else 'near', 'mandatory': False}
            if isinstance(wish.get('distanceMetres'), (int, float)):
                rule['distanceMetres'] = wish['distanceMetres']
        elif wish.get('tableId') and any(t['id'] == wish['tableId'] for t in tables):
            rule = {'type': 'fixed_table', 'guests': [gid], 'tableId': wish['tableId'], 'mandatory': False}
        else:
            rule = {'type': 'distribution', 'guests': [gid], 'tableIds': front, 'mandatory': False}
        rule.update(id=f'care:vip:{gid}', text=f"VIP {g.get('name', gid)}")
        rules.append(rule)
        notes['vip'].append(gid)
    return plan, notes


def seat_beside_guardians(plan, rules, assignment, notes):
    """Within each table, exchange chairs so a child sits next to their guardian when the chairs allow."""
    tables = {t['id']: t for t in plan.get('tables', [])}
    # In a repair only newly seated guests may move, so the movement the repair minimised stays as reported.
    settled = set(plan.get('approved') or {})
    beside = 0
    for pair in notes['guardians']:
        child, guardian = pair['child'], pair['guardian']
        if child not in assignment or guardian not in assignment:
            continue
        table = tables[rules.table[assignment[guardian]]]
        if adjacent(table, assignment[child], assignment[guardian]):
            beside += 1
            continue
        occupant = {cid: gid for gid, cid in assignment.items()}
        done = False
        if child in settled:
            notes['warnings'].append(f"{rules.guests[child].get('name', child)} keeps their approved chair, not beside their guardian.")
            continue
        for chair in table.get('chairs', []):
            if not adjacent(table, chair['id'], assignment[guardian]):
                continue
            other = occupant.get(chair['id'])
            if other and (other in settled or rules.guests[other].get('pin') or other in {p['guardian'] for p in notes['guardians']}
                          or other in {p['child'] for p in notes['guardians']}):
                continue
            trial = dict(assignment)
            trial[child] = chair['id']
            if other:
                trial[other] = assignment[child]
            changed = {child: trial[child], **({other: trial[other]} if other else {})}
            if rules.valid(trial, changed):
                assignment.update(changed)
                beside += 1
                done = True
                break
        if not done:
            notes['warnings'].append(f"{rules.guests[child].get('name', child)} shares a table with their guardian but not a neighbouring chair.")
    notes['besideGuardian'] = beside
    return assignment
