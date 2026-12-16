"""Evaluate planner-supplied chair changes against the approved seating baseline."""
from baithak.limits import MAX_CHAIRS
import copy
from solver import solve
from optimization import preference_key


def _rank(result):
    placement, social, neighbors = preference_key(result.get('optimization', {}))
    return (0 if result.get('assignments') else 1, result.get('tableMoves', 10**9),
            result.get('chairMoves', 10**9), -placement, -social, -neighbors, result.get('label', ''))


def replacements(plan, chair_id, candidate_ids, seconds=15):
    """Evaluate the induced repair of each nominated candidate without altering pins."""
    if not isinstance(candidate_ids, list) or not 1 <= len(candidate_ids) <= 12 or len(set(candidate_ids)) != len(candidate_ids):
        raise ValueError('Select between one and twelve different replacement candidates.')
    if not any(c['id'] == chair_id for table in plan['tables'] for c in table['chairs']):
        raise ValueError('Select an existing chair.')
    options, unavailable, profiles = [], [], {}
    for gid in candidate_ids:
        candidate = next((g for g in plan['guests'] if g['id'] == gid), None)
        if not candidate or candidate.get('rsvp', 'confirmed') != 'confirmed':
            result = dict(status='invalid', messages=['Choose a confirmed guest.'])
        elif candidate.get('pin') and candidate['pin'] != chair_id:
            result = dict(status='infeasible', messages=['This guest is pinned elsewhere.'])
        else:
            guests = [dict(g, pin=chair_id) if g['id'] == gid else g for g in plan['guests']]
            result = solve(dict(plan, guests=guests), seconds=seconds / len(candidate_ids), profile_cache=profiles)
            for change in result.get('changes', []):
                if change['guestId'] == gid:
                    change['reason'] = 'Selected as replacement'
        target = options if result.get('assignments') else unavailable
        target.append(dict(guestId=gid, chairId=chair_id, **result))
    return {'options': sorted(options, key=_rank), 'unavailable': unavailable}


def compare(plan, options, seconds=15):
    if not isinstance(options, list) or not 1 <= len(options) <= 4: raise ValueError('Provide between one and four venue options.')
    results, profiles = [], {}
    for option in options:
        if not isinstance(option, dict) or not isinstance(option.get('label'), str) or len(option['label']) > 120: raise ValueError('Each option needs a short label.')
        if not isinstance(option.get('resources', ''), str) or len(option.get('resources', '')) > 200: raise ValueError('Invalid resource description.')
        extra = option.get('addTables', [])
        if not isinstance(extra, list) or any(not isinstance(t, dict) or not t.get('chairs') for t in extra):
            raise ValueError('Each additional table needs its own ID and chairs.')
        draft = copy.deepcopy(plan)
        draft['tables'].extend(copy.deepcopy(extra))
        available = {c['id'] for t in draft['tables'] for c in t.get('chairs', [])}
        changes = option.get('chairOverrides', [])
        if not isinstance(changes, list) or len(changes) > MAX_CHAIRS: raise ValueError('Invalid chair changes.')
        seen = set()
        for change in changes:
            if not isinstance(change, dict) or change.get('chairId') not in available or change['chairId'] in seen or set(change) != {'chairId', 'warm'} or type(change['warm']) is not bool:
                raise ValueError('Each chair change must reference one known chair and a confirmed warm value.')
            seen.add(change['chairId'])
        mapping = {c['id']: c for table in draft['tables'] for c in table['chairs']}
        for change in changes: mapping[change['chairId']]['warm'] = change['warm']
        result = solve(draft, seconds=seconds / len(options), profile_cache=profiles)
        results.append({'label':option['label'], 'chairOverrides':changes, 'addTables':extra,
                        'resources':option.get('resources', ''), **result})
    results.sort(key=_rank)
    return {'options':results}
