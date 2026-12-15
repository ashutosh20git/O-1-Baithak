"""Chair-level CP-SAT seating model. Mandatory constraints are never weighted."""
from collections import defaultdict
from ortools.sat.python import cp_model
from baithak.limits import MAX_GUESTS, MAX_CHAIRS

def initial_solution(guests, tables, rules, pins, suitable, seconds):
    """Find table assignments with Hall constraints, then match actual chairs."""
    model = cp_model.CpModel()
    # Unpinned guests without individual rules are interchangeable within a
    # suitability class. Use one bounded count per class/table and expand
    # those counts to unique individuals before matching chairs.
    linked = {gid for rule in rules for gid in rule['guests']}
    groups = defaultdict(list)
    for guest in guests:
        group = ('person', guest['id']) if guest['id'] in linked or guest.get('pin') else (
            'needs', bool(guest.get('warmRequired')), bool(guest.get('wheelchair')))
        groups[group].append(guest)
    members_by_id = {group[0]['id']: group for group in groups.values()}
    representatives = [group[0] for group in groups.values()]
    x, candidates = {}, {}
    for g in representatives:
        count = len(members_by_id[g['id']])
        options = []
        for table in tables:
            tid = table['id']
            seats = [c['id'] for c in table.get('chairs', []) if suitable(g, c)]
            candidates[g['id'], tid] = seats
            var = model.NewIntVar(0, min(count, len(seats)), '')
            x[g['id'], tid] = var
            options.append(var)
        model.Add(sum(options) == count)
    for table in tables:
        tid = table['id']
        classes = defaultdict(list)
        for g in representatives:
            if g.get('pin'):
                model.Add(x[g['id'], tid] == int(any(c['id'] == g['pin'] for c in table.get('chairs', []))))
                continue
            possible = frozenset(candidates[g['id'], tid])
            if possible: classes[possible].append(x[g['id'], tid])
        sets = list(classes)
        # Unpinned guests have four suitability classes: ordinary, warm,
        # wheelchair, and warm wheelchair. Each union gives a Hall inequality.
        for mask in range(1, 1 << len(sets)):
            union = frozenset().union(*(sets[i] for i in range(len(sets)) if mask & (1 << i)))
            relevant = [var for possible, variables in classes.items() if possible <= union for var in variables]
            model.Add(sum(relevant) <= len(union))
    for rule in rules:
        members = [gid for gid in rule['guests'] if gid in members_by_id]
        for table in tables:
            tid = table['id']
            if rule['type'] == 'together' and len(members) > 1:
                for other in members[1:]: model.Add(x[members[0], tid] == x[other, tid])
            elif rule['type'] == 'apart' and len(members) == 2:
                model.Add(x[members[0], tid] + x[members[1], tid] <= 1)
            elif rule['type'] == 'fixed_table' and tid == rule['tableId']:
                for member in members: model.Add(x[member, tid] == 1)
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = seconds
    solver.parameters.num_search_workers = 8
    status = solver.Solve(model)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {'status': 'infeasible' if status == cp_model.INFEASIBLE else 'unknown', 'messages': ['No legal seating exists under the current requirements.' if status == cp_model.INFEASIBLE else 'Search timed out before finding a candidate; feasibility is unknown.'], 'seconds':round(solver.WallTime(), 3)}
    assignment = {}
    for table in tables:
        tid = table['id']
        assigned = []
        for gid, group in members_by_id.items():
            for _ in range(solver.Value(x[gid, tid])):
                guest = group.pop()
                candidates[guest['id'], tid] = candidates[gid, tid]
                assigned.append(guest)
        occupant = {g['pin']: g['id'] for g in assigned if g.get('pin')}
        def place(gid, seen):
            for cid in candidates[gid, tid]:
                if cid in seen or cid in pins: continue
                seen.add(cid)
                if cid not in occupant or place(occupant[cid], seen):
                    occupant[cid] = gid
                    return True
            return False
        for g in sorted((g for g in assigned if not g.get('pin')), key=lambda g:len(candidates[g['id'], tid])):
            if not place(g['id'], set()):
                return {'status': 'unknown', 'messages': ['A table could not be matched to chairs; no candidate was approved.']}
        assignment.update({gid:cid for cid,gid in occupant.items()})
    return {'status':'feasible', 'assignments':assignment, 'tableMoves':0, 'chairMoves':0, 'tableMoveLowerBound':0, 'searchScope':'table_and_chair_matching', 'seconds':round(solver.WallTime(), 3)}


def solve(plan, seconds=20, full=False):
    guests = [g for g in plan.get('guests', []) if g.get('rsvp', 'confirmed') == 'confirmed']
    tables = plan.get('tables', [])
    rules = plan.get('rules', [])
    chairs = [(t, c) for t in tables for c in t.get('chairs', [])]
    guest_by_id = {g['id']: g for g in guests}
    table_ids = {t['id'] for t in tables}
    chair_table = {c['id']: t['id'] for t, c in chairs}
    old = plan.get('approved', {})
    old_chair_table = {**chair_table, **plan.get('approvedChairTables', {})}
    if len(guests) > MAX_GUESTS or len(chairs) > MAX_CHAIRS or len(rules) > 2000:
        return {'status': 'invalid', 'messages': ['Plan exceeds the current solver limits.']}
    if len(guest_by_id) != len(guests) or len(table_ids) != len(tables) or len(chair_table) != len(chairs):
        return {'status': 'invalid', 'messages': ['Guest, table and chair IDs must each be unique.']}
    if not guests or not chairs:
        return {'status': 'invalid', 'messages': ['Add confirmed guests and chairs before solving.']}
    if len(guests) > len(chairs):
        return {'status': 'infeasible', 'messages': [f'{len(guests)} confirmed guests need seats, but only {len(chairs)} chairs exist.']}
    shortages = [
        ('warm', sum(bool(g.get('warmRequired')) for g in guests), sum(c.get('warm') is True for _, c in chairs)),
        ('wheelchair-suitable', sum(bool(g.get('wheelchair')) for g in guests), sum(c.get('wheelchair') is True for _, c in chairs)),
        ('both warm and wheelchair-suitable', sum(bool(g.get('warmRequired') and g.get('wheelchair')) for g in guests), sum(c.get('warm') is True and c.get('wheelchair') is True for _, c in chairs))
    ]
    for label, needed, available in shortages:
        if needed > available:
            return {'status': 'infeasible', 'messages': [f'{needed} confirmed guests require {label} chairs, but only {available} have been confirmed.']}
    all_guest_ids = {g['id'] for g in plan.get('guests', [])}
    parent = {g['id']: g['id'] for g in guests}
    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for rule in rules:
        if rule.get('status', 'applied') != 'applied':
            return {'status': 'invalid', 'messages': ['Resolve every pending instruction before solving.']}
        typ = rule.get('type')
        members = rule.get('guests', [])
        if typ not in ('together', 'apart', 'fixed_table') or not members or any(i not in all_guest_ids for i in members):
            return {'status': 'invalid', 'messages': ['A rule has an unsupported type or missing guest.']}
        active = [i for i in members if i in guest_by_id]
        if typ == 'apart' and len(set(members)) != 2:
            return {'status': 'invalid', 'messages': ['An apart rule needs two different guests.']}
        if typ == 'fixed_table' and rule.get('tableId') not in table_ids:
            return {'status': 'invalid', 'messages': ['A fixed-table rule refers to a missing table.']}
        if typ == 'together' and active:
            for i in active[1:]: parent[root(i)] = root(active[0])
    groups = defaultdict(list)
    for g in guests: groups[root(g['id'])].append(g)
    for rule in rules:
        active = [i for i in rule['guests'] if i in guest_by_id]
        if rule['type'] == 'apart' and len(active) == 2 and root(active[0]) == root(active[1]):
            return {'status': 'infeasible', 'messages': [f"{guest_by_id[active[0]]['name']} and {guest_by_id[active[1]]['name']} are required both together and apart."]}
    pins = {}
    for g in guests:
        pin = g.get('pin')
        if pin:
            if pin not in chair_table: return {'status': 'invalid', 'messages': [f"{g['name']} is pinned to a missing chair."]}
            if pin in pins: return {'status': 'infeasible', 'messages': [f"{g['name']} and {guest_by_id[pins[pin]]['name']} are pinned to the same chair."]}
            pins[pin] = g['id']
    def suitable(g, c):
        return (not g.get('warmRequired') or c.get('warm') is True) and (not g.get('wheelchair') or c.get('wheelchair') is True) and (not g.get('pin') or g['pin'] == c['id']) and (c['id'] not in pins or pins[c['id']] == g['id'])
    def fits(group, table):
        matched = {}
        def place(g, seen):
            for c in table.get('chairs', []):
                cid = c['id']
                if cid in seen or not suitable(g, c): continue
                seen.add(cid)
                if cid not in matched or place(matched[cid], seen):
                    matched[cid] = g
                    return True
            return False
        return all(place(g, set()) for g in group)
    lower_bound = 0
    for group in groups.values():
        if len(group) < 2: continue
        eligible = [t for t in tables if fits(group, t)]
        if not eligible:
            return {'status': 'infeasible', 'messages': ['Together group ' + ', '.join(g['name'] for g in group) + f' needs {len(group)} suitable chairs at one table; no table can fit them with the current pins and requirements.']}
        if old:
            # For each feasible table, at least this many continuing outsiders must leave.
            group_ids = {g['id'] for g in group}
            forced = []
            for table in eligible:
                occupied_outsiders = sum(1 for g in guests if g['id'] not in group_ids and old_chair_table.get(old.get(g['id'])) == table['id'])
                forced.append(max(0, occupied_outsiders + len(group) - len(table['chairs'])))
            lower_bound = max(lower_bound, min(forced))
    if not old and not full:
        return initial_solution(guests, tables, rules, pins, suitable, seconds)
    model = cp_model.CpModel()
    y, x = {}, {}
    by_chair, by_table = defaultdict(list), defaultdict(list)
    occupied = {old[g['id']] for g in guests if old.get(g['id']) in chair_table}
    restricted = bool(old) and not full
    for g in guests:
        eligible = []
        for t, c in chairs:
            cid = c['id']
            if not suitable(g, c): continue
            if restricted and g['id'] in old and cid != old[g['id']] and cid in occupied: continue
            v = model.NewBoolVar(f"y_{g['id']}_{cid}")
            y[g['id'], cid] = v
            eligible.append(v); by_chair[cid].append(v); by_table[g['id'], t['id']].append(v)
        if not eligible:
            if restricted: return solve(plan, seconds, True)
            return {'status': 'infeasible', 'messages': [f"{g['name']} has no eligible chair. Check warmth, accessibility and pins."]}
        model.AddExactlyOne(eligible)
    for values in by_chair.values(): model.AddAtMostOne(values)
    for g in guests:
        for t in tables:
            v = model.NewBoolVar(f"x_{g['id']}_{t['id']}")
            x[g['id'], t['id']] = v
            model.Add(v == sum(by_table[g['id'], t['id']]))
    for rule in rules:
        members = [i for i in rule['guests'] if i in guest_by_id]
        if rule['type'] == 'together' and len(members) > 1:
            for t in tables:
                for other in members[1:]: model.Add(x[members[0], t['id']] == x[other, t['id']])
        if rule['type'] == 'apart' and len(members) == 2:
            for t in tables: model.Add(x[members[0], t['id']] + x[members[1], t['id']] <= 1)
        if rule['type'] == 'fixed_table':
            for member in members: model.Add(x[member, rule['tableId']] == 1)
    table_moves, chair_moves = [], []
    for g in guests:
        previous = old.get(g['id'])
        if previous in old_chair_table:
            previous_table = old_chair_table[previous]
            table_moves.append(1 - x[g['id'], previous_table] if previous_table in table_ids else 1)
            chair_moves.append(1 - y.get((g['id'], previous), 0))
    model.Minimize((len(guests) + 1) * sum(table_moves) + sum(chair_moves))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = seconds
    solver.parameters.num_search_workers = 8
    result = solver.Solve(model)
    if restricted and result not in (cp_model.OPTIMAL, cp_model.FEASIBLE): return solve(plan, seconds, True)
    if result not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {'status': 'infeasible' if result == cp_model.INFEASIBLE else 'unknown', 'messages': ['No legal seating exists under the current requirements.' if result == cp_model.INFEASIBLE else 'Search timed out before finding a candidate; feasibility is unknown.'], 'seconds': round(solver.WallTime(), 3)}
    assignments = {gid: cid for (gid, cid), var in y.items() if solver.BooleanValue(var)}
    tm = sum(1 for gid, cid in assignments.items() if old.get(gid) in old_chair_table and old_chair_table[old[gid]] != chair_table[cid])
    cm = sum(1 for gid, cid in assignments.items() if old.get(gid) in old_chair_table and old[gid] != cid)
    certified = result == cp_model.OPTIMAL and (not restricted or (tm == lower_bound and cm == tm))
    return {'status': 'optimal' if certified else 'feasible', 'assignments': assignments, 'tableMoves': tm, 'chairMoves': cm, 'tableMoveLowerBound': lower_bound, 'searchScope': 'vacancies' if restricted else 'complete', 'seconds': round(solver.WallTime(), 3)}
