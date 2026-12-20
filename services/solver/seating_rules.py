"""Compile the same mandatory rules for CP-SAT, candidate moves and chair audits."""
from collections import Counter, defaultdict
from math import ceil, hypot, isfinite


def _number(value):
    if type(value) not in (int, float) or not isfinite(value):
        raise ValueError('Use a measured distance or numeric table precedence.')
    return value


def suitable(guest, chair):
    return ((not guest.get('pin') or guest['pin'] == chair['id'])
            and (not guest.get('warmRequired') or chair.get('warm') is True)
            and (not guest.get('wheelchair') or chair.get('wheelchair') is True)
            # Care facts from baithak.care: locked tables, highchair spaces, no infant in a draught.
            and (not chair.get('locked') or guest.get('pin') == chair['id'])
            and (not guest.get('highchairRequired') or chair.get('highchair') is True)
            and (not chair.get('draught') or guest.get('type') != 'infant'))


class SeatingRules:
    def __init__(self, plan):
        all_guests = {g['id']: g for g in plan.get('guests', [])}
        self.guests = {k: g for k, g in all_guests.items() if g.get('rsvp', 'confirmed') == 'confirmed'}
        self.tables = {t['id']: t for t in plan.get('tables', [])}
        self.chairs = {c['id']: c for t in self.tables.values() for c in t.get('chairs', [])}
        self.table = {c['id']: tid for tid, t in self.tables.items() for c in t.get('chairs', [])}
        self.rank = {tid: _number(t.get('precedence', i+1)) for i, (tid, t) in enumerate(self.tables.items())}
        self.hard, self.soft = [], []
        self.by_guest = defaultdict(set)
        if len(all_guests) != len(plan.get('guests', [])):
            raise ValueError('Guest IDs must each be unique.')
        if len(self.tables) != len(plan.get('tables', [])) or len(self.chairs) != sum(
                len(t.get('chairs', [])) for t in self.tables.values()):
            raise ValueError('Table and chair IDs must each be unique.')
        if plan.get('requirements', '').strip() and plan.get('requirementsResolved') is False:
            raise ValueError('Review the unresolved instructions before seating.')
        for guest_id, guest in all_guests.items():
            if guest_id not in self.guests and guest.get('pin'):
                raise ValueError(f"Confirm release of the pin for {guest.get('name', guest_id)} first.")
        for i, raw in enumerate(plan.get('rules', [])):
            try:
                rule = self._compile(raw, all_guests, plan.get('amenities', []))
            except ValueError as exc:
                raise ValueError(f"Rule {i+1} ({raw.get('text') or raw.get('type')}): {exc}") from exc
            if not rule['guests']:
                continue
            if rule.get('mandatory', True):
                for gid in rule['guests'] + rule.get('others', []):
                    self.by_guest[gid].add(len(self.hard))
                self.hard.append(rule)
            else:
                self.soft.append(rule)

    def _compile(self, raw, all_guests, amenities):
        if raw.get('status', 'applied') != 'applied':
            raise ValueError('Resolve every pending instruction before solving.')
        if type(raw.get('mandatory', True)) is not bool:
            raise ValueError('Set mandatory to true or false.')
        kind, members = raw.get('type'), raw.get('guests', [])
        if kind == 'role':
            role = raw.get('role', '').strip().casefold()
            if not role:
                raise ValueError('Choose a guest role.')
            matching = [gid for gid, g in all_guests.items() if (g.get('role') or '').casefold() == role]
            if any(gid not in matching for gid in members):
                raise ValueError('Select only guests with the specified role.')
            members = members or matching
        if not isinstance(members, list) or not members or len(set(members)) != len(members) or not set(members) <= all_guests.keys():
            raise ValueError('Select distinct guests from this list.')
        if (kind == 'apart' and len(members) != 2) or (kind in ('together', 'precedence') and len(members) < 2):
            raise ValueError('Choose two different guests for apart, or at least two for together or precedence.')
        active = [gid for gid in members if gid in self.guests]
        rule = dict(raw, guests=active)
        if kind == 'separate':
            others = raw.get('others', [])
            if (not isinstance(others, list) or not others or len(set(others)) != len(others)
                    or not set(others) <= all_guests.keys() or set(others) & set(members)):
                raise ValueError('Choose different guests for each side.')
            rule['others'] = [gid for gid in others if gid in self.guests]
            if not rule['others']:
                rule['guests'] = []
            return rule
        if kind in ('together', 'apart', 'precedence'):
            return rule
        if kind == 'proximity':
            amenity = next((a for a in amenities if a['id'] == raw.get('amenityId')), None)
            direction = raw.get('direction')
            if not amenity or direction not in ('near', 'far'):
                raise ValueError('Select an existing amenity and near or far.')
            distances = {tid: hypot(*(_number(t.get(axis)) - _number(amenity.get(axis))
                                      for axis in ('xMetres', 'yMetres'))) for tid, t in self.tables.items()}
            threshold = raw.get('distanceMetres')
            if threshold is None and not raw.get('mandatory', True):
                low, high = min(distances.values()), max(distances.values())
                threshold = low + (high - low) * (1/3 if direction == 'near' else 2/3)
            if _number(threshold) < 0:
                raise ValueError('Distance cannot be negative.')
            rule['distances'] = distances
            rule['allowed'] = {t for t, d in distances.items()
                               if (d <= threshold if direction == 'near' else d >= threshold)}
            return rule
        if kind == 'fixed_table' or (kind == 'head_table' and raw.get('tableId')):
            table_ids = [raw.get('tableId')]
        elif kind == 'head_table':
            table_ids = [tid for tid, t in self.tables.items() if t.get('headTable')]
        elif kind in ('distribution', 'role'):
            table_ids = raw.get('tableIds')
        else:
            raise ValueError('Unsupported rule type.')
        if not isinstance(table_ids, list) or not table_ids or len(set(table_ids)) != len(table_ids) or not set(table_ids) <= self.tables.keys():
            raise ValueError('Select participating tables that exist in this room.')
        rule['allowed'] = set(table_ids)
        if kind == 'distribution':
            rule['limit'] = ceil(len(active) / len(table_ids))
        return rule

    def add_constraints(self, model, x):
        # Rank only needs an ordinal representation, even for fractional priorities.
        ranks = {value: i for i, value in enumerate(sorted(set(self.rank.values())))}
        for rule in self.hard:
            members, kind = rule['guests'], rule['type']
            if kind == 'precedence':
                order = [sum(ranks[self.rank[t]] * x[g, t] for t in self.tables) for g in members]
                for a, b in zip(order, order[1:]):
                    model.Add(a <= b)
                continue
            for t in self.tables:
                if kind == 'together':
                    for other in members[1:]:
                        model.Add(x[members[0], t] == x[other, t])
                elif kind == 'apart' and len(members) == 2:
                    model.Add(x[members[0], t] + x[members[1], t] <= 1)
                elif kind == 'separate':
                    # One side per table: a flag per side, at most one flag set.
                    side_a, side_b = model.NewBoolVar(''), model.NewBoolVar('')
                    for g in members:
                        model.Add(x[g, t] <= side_a)
                    for g in rule['others']:
                        model.Add(x[g, t] <= side_b)
                    model.Add(side_a + side_b <= 1)
                elif 'allowed' in rule and t not in rule['allowed']:
                    model.Add(sum(x[g, t] for g in members) == 0)
                elif kind == 'distribution':
                    model.Add(sum(x[g, t] for g in members) <= rule['limit'])

    def holds(self, rule, assignment):
        tables = [self.table[assignment[g]] for g in rule['guests']]
        if rule['type'] == 'precedence':
            return all(self.rank[a] <= self.rank[b] for a, b in zip(tables, tables[1:]))
        if rule['type'] == 'together':
            return len(set(tables)) <= 1
        if rule['type'] == 'apart':
            return len(set(tables)) == len(tables)
        if rule['type'] == 'separate':
            # Partial seatings (the greedy seed) compare only the other side's people seated so far.
            return not set(tables) & {self.table[assignment[g]] for g in rule['others'] if g in assignment}
        return all(t in rule['allowed'] for t in tables) and (
            rule['type'] != 'distribution' or max(Counter(tables).values()) <= rule['limit'])

    def valid(self, assignment, changed=None):
        if changed is None:
            if self.guests.keys() != assignment.keys() or len(set(assignment.values())) != len(assignment):
                return False
            changed, checks = assignment, self.hard
        else:
            indices = set().union(*(self.by_guest.get(g, ()) for g in changed))
            checks = (self.hard[i] for i in indices)
        return (all(assignment[g] in self.chairs and suitable(self.guests[g], self.chairs[assignment[g]])
                    for g in changed) and all(self.holds(r, assignment) for r in checks))
