"""Explanations and measures over a plan and a seating.

- explain(plan): when no seating exists, the smallest set of requirements that cannot all hold (a deletion
  filter, each step a real solve), and each single relaxation that is verified to give a seating.
- drama(plan, seating): how close the people who should be kept apart ended up, 0 (calm) to 100.
- satisfaction(plan, seating): per guest, the share of their own evidence that the seating honours.
- accessibility(plan, seating): every chair need, met or not.
- heaters(plan, spares): where spare heaters would warm the chairs that warm-needing guests lack, verified.
Each measure says when there is no evidence rather than inventing a number.
"""
import copy
import math
from collections import defaultdict
from time import monotonic

from . import care

ADJACENT_WEIGHT, TABLE_WEIGHT, NEAR_METRES = 1.0, .7, 8.0


# ---------------------------------------------------------------- infeasibility

def _requirements(plan):
    """Every requirement a planner could relax, with a plain description and how to relax it."""
    guests = {g['id']: g for g in plan.get('guests', [])}
    name = lambda gid: guests.get(gid, {}).get('name', gid)  # noqa: E731
    items = []
    for i, rule in enumerate(plan.get('rules', [])):
        if rule.get('mandatory', True) is False:
            continue
        who = ', '.join(name(g) for g in rule.get('guests', [])[:4]) or rule.get('role') or 'selected guests'
        text = rule.get('text') or f"{rule['type'].replace('_', ' ')}: {who}"
        items.append({'kind': 'rule', 'index': i, 'id': rule.get('id', f'rule-{i + 1}'),
                      'text': text, 'relax': f'Make “{text}” a preference'})
    for gid, g in guests.items():
        if g.get('pin') and g.get('rsvp', 'confirmed') == 'confirmed':
            items.append({'kind': 'pin', 'guest': gid, 'id': f'pin:{gid}', 'text': f'{name(gid)} is pinned to {g["pin"]}',
                          'relax': f'Unpin {name(gid)}'})
        if g.get('warmRequired') and g.get('rsvp', 'confirmed') == 'confirmed':
            items.append({'kind': 'warm', 'guest': gid, 'id': f'warm:{gid}', 'text': f'{name(gid)} needs a warm chair',
                          'relax': f'Treat warmth for {name(gid)} as a preference'})
    for t in plan.get('tables', []):
        if t.get('locked'):
            items.append({'kind': 'lock', 'table': t['id'], 'id': f'lock:{t["id"]}', 'text': f'{t.get("name", t["id"])} is locked',
                          'relax': f'Unlock {t.get("name", t["id"])}'})
    return items


def _relaxed(plan, dropped):
    plan = copy.deepcopy(plan)
    guests = {g['id']: g for g in plan.get('guests', [])}
    tables = {t['id']: t for t in plan.get('tables', [])}
    for item in dropped:
        if item['kind'] == 'rule':
            plan['rules'][item['index']]['mandatory'] = False
        elif item['kind'] == 'pin':
            guests[item['guest']].pop('pin', None)
        elif item['kind'] == 'warm':
            guests[item['guest']].pop('warmRequired', None)
            guests[item['guest']]['warmPreferred'] = True
        elif item['kind'] == 'lock':
            tables[item['table']]['locked'] = False
    return plan


def _status(plan, deadline):
    """'feasible', 'infeasible' or 'unknown' for the hard requirements alone (movement is not a requirement)."""
    from seating_rules import SeatingRules  # the solver package, imported lazily to keep this module light
    from solver import _solve
    try:
        prepared, _ = care.prepare(plan)
        prepared.pop('approved', None)
        prepared.pop('approvedChairTables', None)
        result = _solve(prepared, SeatingRules(prepared), min(deadline, monotonic() + 10), False)
    except ValueError:
        return 'infeasible'
    status = result.get('status')
    return 'feasible' if status in ('feasible', 'optimal') else status if status in ('infeasible', 'unknown') else 'infeasible'


def explain(plan, seconds=30):
    deadline = monotonic() + seconds
    items = _requirements(plan)
    if _status(plan, deadline) != 'infeasible':
        return {'status': 'not_infeasible'}
    if _status(_relaxed(plan, items), deadline) == 'infeasible':
        return {'status': 'complete', 'conflict': [], 'alternatives': [],
                'message': 'Even with every rule, pin, lock and warmth need relaxed, the chairs cannot hold these guests. '
                           'Add chairs, wheelchair spaces or highchair spaces, or review who is confirmed.'}
    # Deletion filter: drop each requirement whose removal keeps the plan infeasible.
    kept = list(items)
    complete = True
    for item in list(items):
        if monotonic() >= deadline:
            complete = False
            break
        trial = [x for x in kept if x is not item]
        if _status(_relaxed(plan, [x for x in items if x not in trial]), deadline) == 'infeasible':
            kept = trial
    alternatives = []
    for item in kept[:8]:
        if monotonic() >= deadline:
            complete = False
            break
        if _status(_relaxed(plan, [item]), deadline) == 'feasible':
            alternatives.append({'id': item['id'], 'change': item['relax']})
    message = ('These requirements cannot all hold: ' + '; '.join(x['text'] for x in kept) + '.'
               + (' Any one of these changes allows a seating: ' + '; '.join(a['change'] for a in alternatives) + '.' if alternatives else ''))
    return {'status': 'complete' if complete else 'partial', 'conflict': [{'id': x['id'], 'text': x['text']} for x in kept],
            'alternatives': alternatives, 'minimal': complete, 'message': message}


# ---------------------------------------------------------------- measures

def _adjacency(plan):
    from neighbors import network  # the same neighbouring chairs the optimiser and the swap audit use
    from seating_rules import SeatingRules
    return network(plan, SeatingRules(plan))[0]


def _seats(plan, seating):
    tables = {c['id']: t for t in plan.get('tables', []) for c in t.get('chairs', [])}
    return tables, care.chair_positions(plan)


def drama(plan, seating):
    """Pairs that should be apart, scored by how close they sit: neighbours 1, same table .7, nearby tables less."""
    tables, where = _seats(plan, seating)
    pairs = {}
    for rule in plan.get('rules', []):
        members = [g for g in rule.get('guests', []) if g in seating]
        if rule['type'] == 'apart' and len(members) == 2:
            pairs[tuple(sorted(members))] = rule.get('text') or 'kept apart by a rule'
        elif rule['type'] == 'separate':
            for a in members:
                for b in rule.get('others', []):
                    if b in seating:
                        pairs.setdefault(tuple(sorted((a, b))), rule.get('text') or 'groups kept separate')
    for pref in plan.get('neighborPreferences', []):
        a, b = pref.get('guestId'), pref.get('neighborGuestId')
        if float(pref.get('value', 0)) < 0 and a in seating and b in seating:
            pairs.setdefault(tuple(sorted((a, b))), 'asked not to sit beside')
    adjacency = _adjacency(plan)
    if not pairs:
        return {'status': 'insufficient_evidence', 'score': None, 'pairs': [],
                'message': 'Add apart rules or “not beside” preferences to measure tension.'}
    scored = []
    for (a, b), why in pairs.items():
        ca, cb = seating[a], seating[b]
        ta, tb = tables.get(ca), tables.get(cb)
        if ta is None or tb is None:
            continue
        if ta is tb:
            weight = ADJACENT_WEIGHT if cb in adjacency.get(ca, ()) else TABLE_WEIGHT
            metres = math.dist(where[ca], where[cb]) if ca in where and cb in where else 0
        else:
            metres = math.dist(where[ca], where[cb]) if ca in where and cb in where else NEAR_METRES
            weight = .5 * max(0, 1 - metres / NEAR_METRES)
        scored.append({'guests': [a, b], 'why': why, 'weight': round(weight, 3), 'metres': round(metres, 1)})
    scored.sort(key=lambda p: -p['weight'])
    score = round(100 * sum(p['weight'] for p in scored) / len(scored)) if scored else 0
    return {'status': 'complete', 'score': score, 'pairs': scored[:20], 'pairCount': len(scored),
            'level': 'calm' if score < 15 else 'watch' if score < 40 else 'tense'}


def satisfaction(plan, seating, guest_fit=None):
    """Per guest: the share of their own rules, neighbour wishes, warmth wish and social fit the seating honours."""
    from seating_rules import SeatingRules
    rules = SeatingRules(plan)
    evidence = defaultdict(list)
    for rule in plan.get('rules', []):
        if not rule.get('guests'):
            continue
        held = rules.holds(rule, seating) if all(g in seating for g in rule['guests'] if g in rules.guests) else False
        for g in rule['guests']:
            if g in seating:
                evidence[g].append(1.0 if held else 0.0)
    adjacency = _adjacency(plan)
    wishes = defaultdict(lambda: [0.0, 0.0])
    for pref in plan.get('neighborPreferences', []):
        a, b, w = pref.get('guestId'), pref.get('neighborGuestId'), float(pref.get('value', 0))
        if a in seating and b in seating and w:
            beside = seating[b] in adjacency.get(seating[a], ())
            wishes[a][0] += abs(w) if (beside if w > 0 else not beside) else 0
            wishes[a][1] += abs(w)
    for g, (got, total) in wishes.items():
        evidence[g].append(got / total)
    chairs = {c['id']: c for t in plan.get('tables', []) for c in t.get('chairs', [])}
    for g in seating:
        guest = rules.guests.get(g, {})
        if guest.get('warmPreferred'):
            evidence[g].append(1.0 if chairs.get(seating[g], {}).get('warm') is True else 0.0)
        fit = (guest_fit or {}).get(g, {}).get('status')
        if fit in ('connected', 'possible_match_elsewhere'):
            evidence[g].append(1.0 if fit == 'connected' else 0.0)
    per_guest = {g: round(sum(v) / len(v), 3) for g, v in evidence.items() if v}
    if not per_guest:
        return {'status': 'insufficient_evidence', 'score': None, 'guests': {}, 'withEvidence': 0, 'seated': len(seating)}
    values = sorted(per_guest.values())
    return {'status': 'complete', 'score': round(100 * sum(values) / len(values)), 'lowest': values[0],
            'guests': per_guest, 'withEvidence': len(per_guest), 'seated': len(seating),
            'leastServed': sorted(per_guest, key=per_guest.get)[:10]}


def accessibility(plan, seating):
    prepared, _ = care.prepare(plan)
    chairs = {c['id']: c for t in prepared.get('tables', []) for c in t.get('chairs', [])}
    where = care.chair_positions(prepared)
    washrooms = [a for a in prepared.get('amenities', []) if a.get('type') in ('washroom', 'restroom', 'toilet')
                 and a.get('xMetres') is not None]
    needs = {'wheelchair': [], 'warmth': [], 'highchair': [], 'infantOutOfDraught': [], 'nearWashroom': []}
    for g in prepared.get('guests', []):
        cid = seating.get(g['id'])
        if cid is None:
            continue
        chair = chairs.get(cid, {})
        if g.get('wheelchair'):
            needs['wheelchair'].append((g['id'], chair.get('wheelchair') is True))
        if g.get('warmRequired'):
            needs['warmth'].append((g['id'], chair.get('warm') is True))
        if g.get('highchairRequired'):
            needs['highchair'].append((g['id'], chair.get('highchair') is True))
        if g.get('type') == 'infant':
            needs['infantOutOfDraught'].append((g['id'], not chair.get('draught')))
        if g.get('nearWashroom') and washrooms and cid in where:
            metres = min(math.dist(where[cid], (a['xMetres'], a['yMetres'])) for a in washrooms)
            needs['nearWashroom'].append((g['id'], metres <= 10))
    report = {k: {'met': sum(ok for _, ok in v), 'total': len(v), 'unmet': [g for g, ok in v if not ok]}
              for k, v in needs.items() if v}
    total = sum(r['total'] for r in report.values())
    return {'status': 'complete' if total else 'insufficient_evidence', 'needs': report,
            'fulfilment': round(sum(r['met'] for r in report.values()) / total, 4) if total else None}


# ---------------------------------------------------------------- resources

def heaters(plan, spares, radius=care.HEATER_RADIUS, seconds=20):
    """Greedy cover: place up to `spares` heaters at table centres to warm the chairs warm-needing guests lack."""
    prepared, _ = care.prepare(plan)
    confirmed = [g for g in prepared.get('guests', []) if g.get('rsvp', 'confirmed') == 'confirmed']
    chairs = {c['id']: c for t in prepared.get('tables', []) for c in t.get('chairs', [])}
    where = care.chair_positions(prepared)
    need_warm = sum(bool(g.get('warmRequired')) for g in confirmed)
    need_both = sum(bool(g.get('warmRequired') and g.get('wheelchair')) for g in confirmed)
    warm = {c for c, row in chairs.items() if row.get('warm') is True}
    refused = {c for c, row in chairs.items() if row.get('warm') is False}  # a planner's explicit "not warm" stands
    placed = []
    centres = {}
    for t in prepared.get('tables', []):
        points = [where[c['id']] for c in t.get('chairs', []) if c['id'] in where]
        if points:
            centres[t['id']] = (sum(p[0] for p in points) / len(points), sum(p[1] for p in points) / len(points))

    def short(warmed):
        both = sum(1 for c in warmed if chairs[c].get('wheelchair') is True)
        return max(0, need_warm - len(warmed)) + max(0, need_both - both)

    while len(placed) < spares and short(warm):
        best, gain = None, None
        for tid, (x, y) in centres.items():
            new = {c for c, p in where.items() if c not in warm and c not in refused and math.dist(p, (x, y)) <= radius}
            value = (short(warm) - short(warm | new), len(new))
            if new and (gain is None or value > gain):
                best, gain = (tid, x, y, new), value
        if best is None or gain[0] <= 0:
            break
        tid, x, y, new = best
        warm |= new
        placed.append({'type': 'heater', 'name': f'Spare heater by {tid}', 'xMetres': round(x, 2), 'yMetres': round(y, 2),
                       'radiusMetres': radius, 'warms': len(new)})
    result = {'status': 'review_required', 'proposed': placed, 'spares': spares, 'stillShort': short(warm),
              'warmChairsNeeded': need_warm, 'warmChairsAfter': len(warm)}
    if placed:
        trial = copy.deepcopy(plan)
        trial.setdefault('amenities', []).extend({**h, 'id': f'spare-heater-{i + 1}'} for i, h in enumerate(placed))
        result['verified'] = _status(trial, monotonic() + seconds)
    return result
