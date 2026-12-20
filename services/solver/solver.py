"""Chair-level CP-SAT seating model. Mandatory constraints are never weighted."""
from collections import Counter, defaultdict
from ortools.sat.python import cp_model
from baithak.limits import MAX_GUESTS, MAX_CHAIRS, MAX_TABLES
from seating_rules import SeatingRules, suitable as fits_chair
from baithak import analytics, care
from optimization import improve
from time import monotonic

def _greedy_seed(blocks, constraints, candidates, representatives, deadline, group_families):
    """Place the most constrained groups first. A failed guess is never a conflict."""
    free = {t: len(table['chairs']) for t, table in constraints.tables.items()}
    seating, occupied = {}, set()
    family_counts = defaultdict(Counter)
    pending = []
    for block in blocks:
        ids = [g['id'] for g in block]
        checks = set().union(*(constraints.by_guest.get(g, ()) for g in ids))
        allowed = set(free)
        for i in checks:
            rule = constraints.hard[i]
            if 'allowed' in rule:
                allowed.intersection_update(rule['allowed'])
        possible = [t for t in free if t in allowed and free[t] >= len(ids)
                    and all(candidates[representatives[g], t] for g in ids)]
        if not possible or monotonic() >= deadline:
            return None
        pending.append((possible, ids, checks))

    def hard_rules_hold(checks):
        for i in checks:
            rule = constraints.hard[i]
            partial = [g for g in rule['guests'] if g in seating]
            if not constraints.holds(dict(rule, guests=partial), seating):
                return False
        return True

    def constrained_first(item):
        possible, ids, checks = item
        priority = max(constraints.guests[g].get('priority', 0) for g in ids)
        return len(possible), -len(ids), -len(checks), -priority

    for possible, ids, checks in sorted(pending, key=constrained_first):
        if monotonic() >= deadline:
            return None
        families = [constraints.guests[g]['family'].strip().casefold() for g in ids
                    if group_families and constraints.guests[g].get('family')]
        possible.sort(key=lambda t: (-sum(family_counts[t][f] for f in families), constraints.rank[t]))
        for t in possible:
            if free[t] < len(ids):
                continue
            trial = {}
            for g in sorted(ids, key=lambda a:(len(candidates[representatives[a], t]),
                                               -constraints.guests[a].get('priority', 0))):
                choices = candidates[representatives[g], t]
                chair = next((c for c in choices if c not in occupied and c not in trial.values()), None)
                if chair is None:
                    break
                trial[g] = chair
            if len(trial) != len(ids):
                continue
            seating.update(trial)
            if not hard_rules_hold(checks):
                for g in ids:
                    del seating[g]
                continue
            free[t] -= len(ids)
            occupied.update(trial.values())
            family_counts[t].update(families)
            break
        else:
            return None
    return seating if constraints.valid(seating) else None


def initial_solution(guests, tables, constraints, pins, suitable, deadline, blocks, group_families):
    """Find table assignments with Hall constraints, then match actual chairs."""
    model = cp_model.CpModel()
    # Unpinned guests without individual rules are interchangeable within a
    # suitability class. Use one bounded count per class/table and expand
    # those counts to unique individuals before matching chairs.
    linked = set(constraints.by_guest)
    groups = defaultdict(list)
    for guest in guests:
        group = ('person', guest['id']) if guest['id'] in linked or guest.get('pin') else (
            'needs', bool(guest.get('warmRequired')), bool(guest.get('wheelchair')),
            bool(guest.get('highchairRequired')), guest.get('type') == 'infant')
        groups[group].append(guest)
    members_by_id = {group[0]['id']: group for group in groups.values()}
    representatives = [group[0] for group in groups.values()]
    if len(representatives) * len(tables) > 750000:
        return {'status': 'unknown', 'messages': ['The table model exceeds the search budget. Feasibility is unknown.']}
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
    constraints.add_constraints(model, x)
    rep = {g['id']: key for key, members in members_by_id.items() for g in members}
    # Bound the optional seed to leave most of the search budget for CP-SAT.
    seed = _greedy_seed(blocks, constraints, candidates, rep, min(deadline, monotonic()+.5), group_families)
    if seed:
        counts = Counter((rep[g], constraints.table[c]) for g, c in seed.items())
        for key, var in x.items():
            model.AddHint(var, counts[key])
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = max(0, deadline-monotonic())
    solver.parameters.num_search_workers = 1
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
    if seed and all(solver.Value(var)==counts[key] for key,var in x.items()):
        # Preserve identities within interchangeable classes when CP confirms
        # the seeded table counts, including guests sharing a family.
        assignment = seed
    return {'status':'feasible', 'assignments':assignment, 'greedyHint': bool(seed),
            'tableMoves':0, 'chairMoves':0, 'tableMoveLowerBound':0,
            'searchScope':'table_and_chair_matching', 'seconds':round(solver.WallTime(), 3)}


def _solve(plan, constraints, deadline, full):
    guests = [g for g in plan.get('guests', []) if g.get('rsvp', 'confirmed') == 'confirmed']
    tables = plan.get('tables', [])
    rules = constraints.hard
    chairs = [(t, c) for t in tables for c in t.get('chairs', [])]
    guest_by_id = {g['id']: g for g in guests}
    table_ids = {t['id'] for t in tables}
    chair_table = {c['id']: t['id'] for t, c in chairs}
    old = plan.get('approved', {})
    old_chair_table = {**chair_table, **plan.get('approvedChairTables', {})}
    if len(tables) > MAX_TABLES or len(guests) > MAX_GUESTS or len(chairs) > MAX_CHAIRS or len(rules) > 2000:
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
        ('both warm and wheelchair-suitable', sum(bool(g.get('warmRequired') and g.get('wheelchair')) for g in guests), sum(c.get('warm') is True and c.get('wheelchair') is True for _, c in chairs)),
        ('highchair', sum(bool(g.get('highchairRequired')) for g in guests), sum(c.get('highchair') is True for _, c in chairs))
    ]
    for label, needed, available in shortages:
        if needed > available:
            return {'status': 'infeasible', 'messages': [f'{needed} confirmed guests require {label} chairs, but only {available} have been confirmed.']}
    parent = {g['id']: g['id'] for g in guests}
    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for rule in rules:
        active = rule['guests']
        if rule['type'] == 'together':
            for i in active[1:]: parent[root(i)] = root(active[0])
    groups = defaultdict(list)
    for g in guests: groups[root(g['id'])].append(g)
    for rule in rules:
        active = [i for i in rule['guests'] if i in guest_by_id]
        if rule['type'] == 'apart' and len(active) == 2 and root(active[0]) == root(active[1]):
            return {'status': 'infeasible', 'messages': [f"{guest_by_id[active[0]].get('name',active[0])} and {guest_by_id[active[1]].get('name',active[1])} are required both together and apart."]}
    pins = {}
    for g in guests:
        pin = g.get('pin')
        if pin:
            if pin not in chair_table: return {'status': 'invalid', 'messages': [f"{g.get('name', g['id'])} is pinned to a missing chair."]}
            if pin in pins: return {'status': 'infeasible', 'messages': [f"{g.get('name', g['id'])} and {guest_by_id[pins[pin]].get('name',pins[pin])} are pinned to the same chair."]}
            pins[pin] = g['id']
    def suitable(g, c):
        return fits_chair(g, c) and (c['id'] not in pins or pins[c['id']] == g['id'])
    for rule in rules:
        if 'allowed' not in rule:
            continue
        for gid in rule['guests']:
            g = guest_by_id[gid]
            if not any(t['id'] in rule['allowed'] and suitable(g, c) for t, c in chairs):
                target = rule.get('text') or rule['type'].replace('_', ' ')
                return {'status':'infeasible', 'messages':[f"{g.get('name',gid)} has no eligible chair for {target}. Review the pin, the target or chair suitability."]}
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
        group_ids = {g['id'] for g in group}
        eligible = [t for t in tables if fits(group, t)]
        if not eligible:
            possible = [(sum(c['id'] not in pins or pins[c['id']] in group_ids for c in t['chairs']),
                         t.get('name', t['id'])) for t in tables
                        if all(any(suitable(g, c) for c in t['chairs']) for g in group)]
            best = max(possible, default=(0, ''))
            detail = f" At most {best[0]} places are available at {best[1]}." if best[1] and best[0] < len(group) else ''
            return {'status': 'infeasible', 'messages': ['Together group ' + ', '.join(g.get('name', g['id']) for g in group)
                    + f' needs {len(group)} suitable chairs at one table.' + detail + ' Review pins, group size and chair requirements.']}
        if old:
            # For each feasible table, at least this many continuing outsiders must leave.
            forced = []
            for table in eligible:
                occupied_outsiders = sum(1 for g in guests if g['id'] not in group_ids and old_chair_table.get(old.get(g['id'])) == table['id'])
                forced.append(max(0, occupied_outsiders + len(group) - len(table['chairs'])))
            lower_bound = max(lower_bound, min(forced))
    if not old and not full:
        return initial_solution(guests, tables, constraints, pins, suitable, deadline, groups.values(),
                                plan.get('groupFamilies', True))
    model = cp_model.CpModel()
    y, x = {}, defaultdict(int)
    by_chair, by_table = defaultdict(list), defaultdict(list)
    occupied = {old[g['id']] for g in guests if old.get(g['id']) in chair_table}
    restricted = bool(old) and not full
    # A failed heater can affect a full room. Let affected guests trade
    # places with a suitable occupant instead of freezing every taken chair.
    displaced = {g['id'] for g in guests if old.get(g['id']) in chair_table
                 and not suitable(g, constraints.chairs[old[g['id']]])}
    occupied.difference_update(old[g] for g in displaced)
    if displaced:
        for table in tables:
            tid = table['id']
            leaving = sum(1 for gid in displaced if old_chair_table[old[gid]] == tid
                          and not any(suitable(guest_by_id[gid], c) for c in table['chairs']))
            outside = sum(1 for g in guests if old.get(g['id']) in old_chair_table
                          and old_chair_table[old[g['id']]] != tid)
            available = len(chairs) - len(table['chairs']) - outside
            lower_bound = max(lower_bound, leaving + max(0, leaving - available))
    # Avoid allocating millions of Python/CP-SAT variables after a failed local repair.
    pairs = (len(guests) * len(chairs) - max(0, len(occupied)-1) * len(occupied)
             if restricted else len(guests) * len(chairs))
    if pairs > 750000 or monotonic() >= deadline:
        return {'status': 'unknown', 'messages': ['Repair exceeds the current search budget. Feasibility is unknown.']}
    for g in guests:
        eligible = []
        for t, c in chairs:
            cid = c['id']
            if not suitable(g, c): continue
            if restricted and g['id'] in old and g['id'] not in displaced and cid != old[g['id']] and cid in occupied: continue
            v = model.NewBoolVar(f"y_{g['id']}_{cid}")
            y[g['id'], cid] = v
            eligible.append(v); by_chair[cid].append(v); by_table[g['id'], t['id']].append(v)
        if not eligible:
            if restricted: return _solve(plan, constraints, deadline, True)
            return {'status': 'infeasible', 'messages': [f"{g.get('name', g['id'])} has no eligible chair. Check warmth, accessibility and pins."]}
        model.AddExactlyOne(eligible)
    for values in by_chair.values(): model.AddAtMostOne(values)
    # The exactly-one constraint makes each table sum a Boolean indicator.
    # A vacancy repair only needs expressions for reachable tables.
    for key, variables in by_table.items():
        x[key] = sum(variables)
    constraints.add_constraints(model, x)
    table_moves, chair_moves = [], []
    for g in guests:
        previous = old.get(g['id'])
        if previous in old_chair_table:
            previous_table = old_chair_table[previous]
            table_moves.append(1 - x[g['id'], previous_table] if previous_table in table_ids else 1)
            chair_moves.append(1 - y.get((g['id'], previous), 0))
    model.Minimize((len(guests) + 1) * sum(table_moves) + sum(chair_moves))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = max(0, deadline-monotonic())
    solver.parameters.num_search_workers = 1
    result = solver.Solve(model)
    if restricted and result not in (cp_model.OPTIMAL, cp_model.FEASIBLE): return _solve(plan, constraints, deadline, True)
    if result not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {'status': 'infeasible' if result == cp_model.INFEASIBLE else 'unknown', 'messages': ['No legal seating exists under the current requirements.' if result == cp_model.INFEASIBLE else 'Search timed out before finding a candidate; feasibility is unknown.'], 'seconds': round(solver.WallTime(), 3)}
    assignments = {gid: cid for (gid, cid), var in y.items() if solver.BooleanValue(var)}
    tm = sum(1 for gid, cid in assignments.items() if old.get(gid) in old_chair_table and old_chair_table[old[gid]] != chair_table[cid])
    cm = sum(1 for gid, cid in assignments.items() if old.get(gid) in old_chair_table and old[gid] != cid)
    stable_ids = all(old_chair_table[c] == tid for c, tid in chair_table.items())
    certified = result == cp_model.OPTIMAL and (not restricted or (tm == lower_bound and cm == tm and stable_ids))
    if restricted and not certified and len(guests) * len(chairs) <= 50000:
        wider = _solve(plan, constraints, deadline, True)
        if wider.get('assignments') and (wider['tableMoves'], wider['chairMoves']) <= (tm, cm):
            return wider
    return {'status': 'optimal' if certified else 'feasible', 'assignments': assignments, 'tableMoves': tm, 'chairMoves': cm, 'tableMoveLowerBound': lower_bound, 'searchScope': 'vacancies' if restricted else 'complete', 'seconds': round(solver.WallTime(), 3)}


def _changes(plan, rules, assignments):
    old = plan.get('approved', {})
    catalog = {g['id']: g for g in plan.get('approvedGuests', [])}
    current = {g['id']: g for g in plan['guests']}
    previous = {**rules.table, **plan.get('approvedChairTables', {})}
    incoming = defaultdict(list)
    occupants = {cid: gid for gid, cid in assignments.items()}
    for gid, cid in assignments.items():
        if gid not in old:
            incoming[rules.table[cid]].append(current[gid].get('name', gid))
    changes = []
    for gid in dict.fromkeys([*assignments, *old]):
        was, now = old.get(gid), assignments.get(gid)
        before, after = previous.get(was), rules.table.get(now)
        g = current.get(gid, catalog.get(gid, {}))
        meal = g.get('meal', '')
        dietary = g.get('dietary', '')
        old_meal = catalog.get(gid, g).get('meal', '') if was else None
        old_dietary = catalog.get(gid, g).get('dietary', '') if was else None
        if not was:
            reason = 'New seating'
        elif not now:
            reason = 'Departure'
        elif before != after or was != now:
            if g.get('pin'):
                reason = 'Pinned chair'
            elif was not in rules.chairs:
                reason = 'Previous chair removed'
            elif not fits_chair(g, rules.chairs[was]):
                reason = 'Chair no longer suitable'
            elif before != after and incoming[before] and was in occupants:
                reason = 'Freed a place at ' + rules.tables[before].get('name', before) + ' for ' + ', '.join(incoming[before])
            elif was in occupants and occupants[was] != gid:
                reason = 'Previous chair assigned to ' + current[occupants[was]].get('name', occupants[was])
            elif before != after and g.get('guardianResolved') and assignments.get(g['guardianResolved']) and \
                    rules.table[assignments[g['guardianResolved']]] == after:
                guardian = g['guardianResolved']
                reason = 'Stays with ' + current.get(guardian, {}).get('name', guardian) + ', who moved'
            else:
                reason = 'Reassigned during repair'
        elif meal != old_meal or dietary != old_dietary:
            reason = 'Meal changed'
        else:
            continue
        changes.append(dict(guestId=gid, name=g.get('name', gid), meal=meal, previousMeal=old_meal,
                            dietary=dietary, previousDietary=old_dietary, attendance=g.get('attendance'),
                            family=g.get('family', ''), present=g.get('present', False),
                            fromChairId=was, toChairId=now, fromTableId=before, toTableId=after, reason=reason))
    return changes


def solve(plan, seconds=20, full=False, *, profile_cache=None):
    start = monotonic()
    deadline = start + seconds
    try:
        if len(plan.get('rules', [])) > 2000 or any(len(t.get('chairs', [])) > 30 for t in plan.get('tables', [])):
            raise ValueError('Use up to 2,000 rules and 30 chairs per table.')
        written = plan
        plan, care_notes = care.prepare(plan)
        constraints = SeatingRules(plan)
        if any(cid not in constraints.table and cid not in plan.get('approvedChairTables', {})
               for gid, cid in plan.get('approved', {}).items() if gid in constraints.guests):
            raise ValueError('Provide the approved table for every removed chair before repairing.')
        result = _solve(plan, constraints, deadline, full)
        result['care'] = care_notes
        if result.get('status') == 'infeasible' and written.get('explain', True):
            # Name the smallest set of requirements in conflict and the single changes verified to fix it.
            explanation = analytics.explain(written, seconds=max(3, min(15, deadline - monotonic())))
            if explanation.get('message'):
                result['explanation'] = explanation
                result['messages'] = [*result.get('messages', []), explanation['message']]
            spares = (written.get('venue') or {}).get('spareHeaters')
            if isinstance(spares, int) and spares > 0 and any(g.get('warmRequired') for g in written.get('guests', [])):
                proposal = analytics.heaters(written, spares, seconds=max(2, min(10, deadline - monotonic())))
                if proposal['proposed']:
                    result['heaterProposal'] = proposal
                    where = '; '.join(f"{h['name']} at {h['xMetres']} m, {h['yMetres']} m" for h in proposal['proposed'])
                    checked = 'checked: a seating then exists' if proposal.get('verified') == 'feasible' else 'not enough on its own'
                    result['messages'] = [*result.get('messages', []),
                                          f"{len(proposal['proposed'])} spare heater(s) would warm the chairs needed ({checked}): {where}."]
        if result.get('assignments'):
            result['optimization'] = improve(plan, constraints, result['assignments'], deadline, profile_cache)
            care.seat_beside_guardians(plan, constraints, result['assignments'], care_notes)
            if not constraints.valid(result['assignments']):
                return {'status':'unknown', 'messages':['The candidate could not be validated.']}
            result['changes'] = _changes(plan, constraints, result['assignments'])
            if result['status'] == 'optimal':
                result['proof'] = ('Minimum table and chair changes certified by full search.'
                                   if result['searchScope'] == 'complete' else
                                   'The proposal attains the table lower bound and changes only those chairs.')
            else:
                result['proof'] = 'Valid seating. Preference quality and minimum movement are not certified.'
        result['seconds'] = round(monotonic() - start, 3)
        return result
    except (ValueError, KeyError, TypeError, AttributeError, OverflowError) as exc:
        return {'status': 'invalid', 'messages': [str(exc) if isinstance(exc, ValueError) else 'Check the plan fields and references.']}
