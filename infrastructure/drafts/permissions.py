"""Read and write models for the shared planner. Packaged by build.py."""
import json
from pathlib import Path
import sys

here = Path(__file__).resolve().parent
if (here / 'rbac.json').exists():
    policy_path = here / 'rbac.json'
else:  # Source checkout
    sys.path.insert(0, str(here.parents[1] / 'services' / 'solver'))
    policy_path = here.parents[1] / 'config' / 'rbac.json'
from seating_rules import SeatingRules, suitable

POLICY = json.loads(policy_path.read_text(encoding='utf-8'))
ROLES = tuple(k for k in POLICY['roles'] if k != 'owner')
AUDIENCES = POLICY['documentPolicies']['allowedAudiencesByRole']


def can(role, permission):
    return permission in POLICY['roles'].get(role, {}).get('permissions', ())


def valid_approval(plan):
    approved = plan.get('approvedSnapshot')
    revision = plan.get('approvedRevision')
    if not approved:
        return revision is None and not plan.get('approved') and not plan.get('finalizedRevision')
    if (type(revision) is not int or revision > plan['revision']
            or approved.get('id') != plan['id'] or approved.get('revision') != revision
            or approved.get('pendingQuestion') or approved.get('importIssues')
            or approved.get('requirementsResolved') is False
            or plan.get('approved') != approved.get('assignments')):
        return False
    if revision == plan['revision']:
        for field in ('guests', 'tables', 'rules', 'assignments', 'amenities', 'venue'):
            if plan.get(field) != approved.get(field):
                return False
        if plan.get('pendingQuestion') or plan.get('importIssues') or plan.get('requirementsResolved') is False:
            return False
    if plan.get('finalizedRevision', -1) == plan['revision'] and revision != plan['revision']:
        return False
    rules = SeatingRules(approved)
    return bool(rules.guests) and rules.valid(approved['assignments'])


def fields(record, names):
    return {k: record[k] for k in names.split() if isinstance(record.get(k), (str, int, float, bool))}


def room(source):
    tables = []
    for t in source.get('tables', []):
        table = fields(t, 'id name shape topology xMetres yMetres widthMetres heightMetres rotation headTable precedence')
        table['chairs'] = [fields(c, 'id label warm wheelchair localXMetres localYMetres') for c in t['chairs']]
        tables.append(table)
    return dict(venue=fields(source.get('venue', {}), 'name type widthMetres heightMetres'),
                amenities=[fields(a, 'id type name xMetres yMetres widthMetres heightMetres rotation hidden')
                           for a in source.get('amenities', [])], tables=tables)


RULE_LISTS = ('tableIds', 'guests', 'others')
RULE_SCALARS = 'id type mandatory tableId role amenityId direction distanceMetres text status fromChat'


def rule_fields(rule):
    record = fields(rule, RULE_SCALARS)
    for k in RULE_LISTS:
        if k in rule:
            if not isinstance(rule[k], list) or any(not isinstance(v,str) for v in rule[k]):
                raise ValueError
            record[k] = rule[k]
    return record


def merged_rule(previous, patch):
    """Keep planner-only rule fields (reasons, notes) when a family editor saves visible ones."""
    record = rule_fields(patch)
    if previous and previous.get('type') == record.get('type'):
        hidden = {k: v for k, v in previous.items() if k not in RULE_LISTS and k not in RULE_SCALARS.split()}
        return {**hidden, **record}
    return record


LIVE = ('rsvp', 'attendance', 'attendanceUpdatedAt', 'present')


def projection(plan, role, audience=None):
    """Allowlist the plan for one role and purpose. Anything not named here is never sent."""
    if audience is None and can(role, 'guest.private_notes.read'):
        return plan
    venue = role == 'venue_viewer'
    coordinator = not audience and role == 'coordinator'
    approved = plan.get('approvedSnapshot') or None
    # Day-of staff and reports read one approved revision; the draft never changes them.
    source = (approved or {}) if venue or audience else approved if coordinator and approved else plan
    family = not audience and role == 'family_editor'
    names = 'id name type'
    if audience != 'guest':
        names += ' meal dietary'
    if not venue and not audience:
        names += ' rsvp attendance attendanceUpdatedAt present family wheelchair highchair role accessibilityNotes'
    if family:
        names += ' needs gender warmRequired warmPreferred priority pin side relation age'
    seats = {c['id']: f"{t['name']} · {c.get('label', n)}" for t in source.get('tables', [])
             for n, c in enumerate(t.get('chairs', []), 1)}
    live = {g['id']: g for g in plan.get('guests', [])} if coordinator else {}
    guests, assignments = [], {}
    for g in source.get('guests', []):
        cid = source.get('assignments', {}).get(g['id'])
        place = seats.get(cid)
        if (venue or audience) and not place:
            continue
        if place:
            assignments[g['id']] = cid
        guest = fields(g, names)
        if coordinator and g['id'] in live:
            guest.update(fields(live[g['id']], ' '.join(LIVE)))
        if family:
            for k in ('interests', 'favorites'):
                guest[k] = [s for s in g.get(k, []) if isinstance(s, str)]
        guests.append({**guest, 'seat': place})
    if coordinator and approved:
        # Walk-ins and late additions after approval: visible for check-in, never seated here.
        listed = {g['id'] for g in guests}
        guests += [{**fields(g, names), 'seat': None} for g in plan.get('guests', []) if g['id'] not in listed]
    answer = dict(**fields(source, 'name date revision'), guests=guests, assignments=assignments)
    if not audience:
        answer.update(room(source))
        answer['seatingSource'] = 'approved' if source is approved and approved else 'draft'
    if family:
        answer.update(groups=[g for g in source.get('groups', []) if isinstance(g, str)],
                      rules=[rule_fields(r) for r in source.get('rules', [])],
                      approved={k:v for k,v in source.get('approved', {}).items() if isinstance(v,str)})
    return answer


def apply_family(plan, patch):
    """Merge a bounded draft patch without replacing private or approved data."""
    if not patch or set(patch) - {'groups', 'guests', 'assignments', 'rules'}:
        raise ValueError
    if 'groups' in patch:
        groups = patch['groups']
        if not isinstance(groups, list) or any(not isinstance(g, str) or not 0 < len(g) <= 200 for g in groups):
            raise ValueError
        plan['groups'] = list(dict.fromkeys(groups))
    if 'guests' in patch:
        rows = patch['guests']
        if not isinstance(rows, list) or len(rows) > 5000:
            raise ValueError
        existing = {g['id']: g for g in plan['guests']}
        updated = []
        for row in rows:
            gid = row['id']
            if not isinstance(gid, str) or not gid or gid in ('__proto__', 'constructor', 'prototype'):
                raise ValueError
            previous = existing.pop(gid, {})
            guest = dict(previous)
            guest.update(id=gid)
            for k in 'name type family meal dietary role gender needs rsvp pin side relation'.split():
                v = row.get(k)
                if k == 'pin' and v is None:
                    guest[k] = None
                elif k in row:
                    if not isinstance(v, str) or len(v) > 2000:
                        raise ValueError
                    guest[k] = v
            if not guest['name'].strip() or guest['rsvp'] not in ('confirmed', 'pending', 'declined'):
                raise ValueError
            for k in ('highchair','wheelchair','warmRequired','warmPreferred'):
                if k in row:
                    if type(row[k]) is not bool:
                        raise ValueError
                    guest[k] = row[k]
            if 'age' in row:
                if row['age'] is not None and (type(row['age']) not in (int, float) or not 0 <= row['age'] <= 130):
                    raise ValueError
                guest['age'] = row['age']
            if 'priority' in row:
                if type(row['priority']) not in (int, float):
                    raise ValueError
                guest['priority'] = row['priority']
            for k in ('favorites','interests'):
                if k in row:
                    if (not isinstance(row[k], list) or len(row[k]) > 100
                            or any(not isinstance(s, str) or len(s) > 200 for s in row[k])):
                        raise ValueError
                    guest[k] = row[k]
            if previous.get('pin') and previous['pin'] != guest.get('pin') and guest.get('pin'):
                raise ValueError
            if guest.get('present') and guest['rsvp'] != 'confirmed':
                raise ValueError
            updated.append(guest)
        if any(g.get('pin') for g in existing.values()):
            raise ValueError
        plan['guests'] = updated
        plan['neighborPreferences'] = [p for p in plan.get('neighborPreferences', [])
            if not {p['guestId'], p['neighborGuestId']} & existing.keys()]
    if 'rules' in patch:
        if not isinstance(patch['rules'], list) or len(patch['rules']) > 2000:
            raise ValueError
        before = {r.get('id'): r for r in plan.get('rules', []) if isinstance(r, dict)}
        rules = [merged_rule(before.get(r.get('id')), r) for r in patch['rules']]
        if len({r['id'] for r in rules}) != len(rules):
            raise ValueError
        plan['rules'] = rules
        if (plan.get('chat') or {}).get('facts'):
            plan['chat']['facts'].pop('rules', None)
    if 'assignments' in patch:
        plan['assignments'] = patch['assignments']
    model = SeatingRules(plan)
    seats = plan['assignments']
    if not isinstance(seats, dict) or len(set(seats.values())) != len(seats):
        raise ValueError
    for g, chair in seats.items():
        if not suitable(model.guests[g], model.chairs[chair]):
            raise ValueError
    if any(g.get('pin') and g['pin'] != seats.get(gid) for gid, g in model.guests.items()):
        raise ValueError
    if any(set(rule['guests']) <= seats.keys() and not model.holds(rule, seats) for rule in model.hard):
        raise ValueError
    plan['revision'] += 1
