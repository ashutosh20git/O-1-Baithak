"""Audit legal exchanges using directed preferences and actual neighboring chairs."""
from itertools import combinations
from math import isfinite
from seating_rules import SeatingRules

def network(plan, rules):
    guests, adjacency = rules.guests, {}
    for table in plan.get('tables', []):
        seats = table.get('chairs', [])
        for index, chair in enumerate(seats):
            cid = chair['id']
            if 'adjacentChairIds' in chair:
                adjacency[cid] = set(chair['adjacentChairIds'])
            else:
                neighbors = set()
                if index > 0: neighbors.add(seats[index-1]['id'])
                if index + 1 < len(seats): neighbors.add(seats[index+1]['id'])
                if table.get('topology', 'path' if table.get('shape') == 'row' else 'cycle') == 'cycle' and len(seats) > 2:
                    if index == 0: neighbors.add(seats[-1]['id'])
                    if index == len(seats) - 1: neighbors.add(seats[0]['id'])
                adjacency[cid] = neighbors
    if any(other not in adjacency or other == cid or rules.table[other] != rules.table[cid]
           or cid not in adjacency[other] for cid, others in adjacency.items() for other in others):
        raise ValueError('Check that each chair lists its actual neighbors in both directions at this table.')
    preferences = {(p['guestId'], p['neighborGuestId']): float(p['value']) for p in plan.get('neighborPreferences', []) if p.get('guestId') in guests and p.get('neighborGuestId') in guests}
    if not all(isfinite(v) for v in preferences.values()):
        raise ValueError('Neighbor preferences require finite values.')
    return adjacency, preferences


def audit(plan):
    try:
        rules = SeatingRules(plan)
        adjacency, preferences = network(plan, rules)
    except (KeyError, ValueError, TypeError) as exc:
        return {'status':'invalid', 'message':str(exc)}
    assignment = dict(plan.get('approved', {}))
    if not preferences:
        return {'status':'insufficient_evidence', 'message':'Add directed neighbor preferences before running a swap audit.', 'mutualSwaps':[], 'oneSidedSwaps':[]}
    occupant = {cid: gid for gid, cid in assignment.items()}
    def utility(gid):
        return sum(preferences.get((gid, occupant[other]), 0) for other in adjacency.get(assignment[gid], ()) if other in occupant)
    if not rules.valid(assignment):
        return {'status':'invalid', 'message':'The approved assignment is incomplete or violates a pin, chair requirement or mandatory rule.'}
    before = {gid: utility(gid) for gid in assignment}
    mutual, one_sided = [], []
    mutual_count = one_sided_count = checked = 0
    for a, b in combinations(assignment, 2):
        ca, cb = assignment[a], assignment[b]
        assignment[a], assignment[b] = cb, ca
        occupant[ca], occupant[cb] = b, a
        if rules.valid(assignment, (a,b)):
            checked += 1
            after_a, after_b = utility(a), utility(b)
            gain_a, gain_b = after_a - before[a], after_b - before[b]
            if gain_a > 0 or gain_b > 0:
                affected = {occupant[cid] for cid in adjacency.get(ca, set()) | adjacency.get(cb, set()) if cid in occupant} - {a, b}
                candidate = {'guests':[a,b], 'before':[before[a],before[b]], 'after':[after_a,after_b], 'neighborChanges':[{'guestId':gid, 'before':before[gid], 'after':utility(gid)} for gid in sorted(affected)]}
                if gain_a > 0 and gain_b > 0:
                    mutual_count += 1
                    if len(mutual) < 100: mutual.append(candidate)
                else:
                    one_sided_count += 1
                    if len(one_sided) < 100: one_sided.append(candidate)
        assignment[a], assignment[b] = ca, cb
        occupant[ca], occupant[cb] = a, b
    return {'status':'complete', 'utility':before, 'legalPairsChecked':checked, 'mutualCount':mutual_count, 'oneSidedCount':one_sided_count, 'mutualSwaps':mutual, 'oneSidedSwaps':one_sided, 'truncated': mutual_count > len(mutual) or one_sided_count > len(one_sided)}
