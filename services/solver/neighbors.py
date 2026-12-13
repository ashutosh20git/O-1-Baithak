"""Audit legal exchanges using directed preferences and actual neighboring chairs."""
from itertools import combinations

def audit(plan):
    guests = {g['id']: g for g in plan.get('guests', []) if g.get('rsvp', 'confirmed') == 'confirmed'}
    assignment = {gid: cid for gid, cid in plan.get('approved', {}).items() if gid in guests}
    chairs, table_of, adjacency = {}, {}, {}
    for table in plan.get('tables', []):
        seats = table.get('chairs', [])
        for index, chair in enumerate(seats):
            cid = chair['id']; chairs[cid] = chair; table_of[cid] = table['id']
            if 'adjacentChairIds' in chair:
                adjacency[cid] = set(chair['adjacentChairIds'])
            else:
                neighbors = set()
                if index > 0: neighbors.add(seats[index-1]['id'])
                if index + 1 < len(seats): neighbors.add(seats[index+1]['id'])
                if table.get('topology', 'cycle') == 'cycle' and len(seats) > 2:
                    if index == 0: neighbors.add(seats[-1]['id'])
                    if index == len(seats) - 1: neighbors.add(seats[0]['id'])
                adjacency[cid] = neighbors
    if any(cid not in chairs for cid in assignment.values()) or len(set(assignment.values())) != len(assignment):
        return {'status':'invalid', 'message':'Assignments must reference unique existing chairs.'}
    if any(rule.get('type') not in ('together', 'apart', 'fixed_table') or rule.get('status', 'applied') != 'applied' for rule in plan.get('rules', [])):
        return {'status':'unsupported_constraints', 'message':'Resolve unsupported or pending rules before auditing.'}
    preferences = {(p['guestId'], p['neighborGuestId']): float(p['value']) for p in plan.get('neighborPreferences', []) if p.get('guestId') in guests and p.get('neighborGuestId') in guests}
    if not preferences:
        return {'status':'insufficient_evidence', 'message':'Add directed neighbor preferences before running a swap audit.', 'mutualSwaps':[], 'oneSidedSwaps':[]}
    occupant = {cid: gid for gid, cid in assignment.items()}
    def utility(gid):
        return sum(preferences.get((gid, occupant[other]), 0) for other in adjacency.get(assignment[gid], ()) if other in occupant)
    def legal(gid, cid):
        g, chair = guests[gid], chairs[cid]
        return (not g.get('pin') or g['pin'] == cid) and (not g.get('warmRequired') or chair.get('warm') is True) and (not g.get('wheelchair') or chair.get('wheelchair') is True)
    def rules_hold():
        for rule in plan.get('rules', []):
            members = [gid for gid in rule.get('guests', []) if gid in assignment]
            tables = [table_of[assignment[gid]] for gid in members]
            if rule['type'] == 'together' and len(set(tables)) > 1: return False
            if rule['type'] == 'apart' and len(tables) == 2 and tables[0] == tables[1]: return False
            if rule['type'] == 'fixed_table' and any(table != rule.get('tableId') for table in tables): return False
        return True
    if not all(legal(gid, cid) for gid, cid in assignment.items()) or not rules_hold():
        return {'status':'invalid', 'message':'The approved assignment violates a pin, chair requirement or supported rule.'}
    before = {gid: utility(gid) for gid in assignment}
    mutual, one_sided = [], []
    mutual_count = one_sided_count = checked = 0
    for a, b in combinations(assignment, 2):
        ca, cb = assignment[a], assignment[b]
        if not legal(a, cb) or not legal(b, ca): continue
        assignment[a], assignment[b] = cb, ca
        occupant[ca], occupant[cb] = b, a
        if rules_hold():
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
    return {'status':'complete', 'legalPairsChecked':checked, 'mutualCount':mutual_count, 'oneSidedCount':one_sided_count, 'mutualSwaps':mutual, 'oneSidedSwaps':one_sided, 'truncated': mutual_count > len(mutual) or one_sided_count > len(one_sided)}
