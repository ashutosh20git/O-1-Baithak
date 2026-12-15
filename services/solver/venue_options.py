"""Evaluate planner-supplied chair changes against the approved seating baseline."""
from baithak.limits import MAX_CHAIRS
import copy
from solver import solve

def compare(plan, options, seconds=15):
    if not isinstance(options, list) or not 1 <= len(options) <= 4: raise ValueError('Provide between one and four venue options.')
    available = {c['id'] for t in plan.get('tables', []) for c in t.get('chairs', [])}
    results = []
    for option in options:
        if not isinstance(option, dict) or not isinstance(option.get('label'), str) or len(option['label']) > 120: raise ValueError('Each option needs a short label.')
        if not isinstance(option.get('resources', ''), str) or len(option.get('resources', '')) > 200: raise ValueError('Invalid resource description.')
        changes = option.get('chairOverrides', [])
        if not isinstance(changes, list) or len(changes) > MAX_CHAIRS: raise ValueError('Invalid chair changes.')
        seen = set()
        for change in changes:
            if not isinstance(change, dict) or change.get('chairId') not in available or change['chairId'] in seen or set(change) != {'chairId', 'warm'} or type(change['warm']) is not bool:
                raise ValueError('Each chair change must reference one known chair and a confirmed warm value.')
            seen.add(change['chairId'])
        draft = copy.deepcopy(plan)
        mapping = {c['id']: c for table in draft['tables'] for c in table['chairs']}
        for change in changes: mapping[change['chairId']]['warm'] = change['warm']
        result = solve(draft, seconds=seconds)
        results.append({'label':option['label'], 'chairOverrides':changes, 'resources':option.get('resources', ''), **result})
    results.sort(key=lambda r: (0 if r.get('assignments') else 1, r.get('tableMoves', 10**9), r.get('chairMoves', 10**9), r['label']))
    return {'options':results}
