"""Evidence-based social fit from explicitly entered interest tags."""
from collections import Counter, defaultdict
from math import log, sqrt

def percentile(values, fraction):
    if not values: return None
    ordered = sorted(values)
    position = (len(ordered) - 1) * fraction
    low = int(position); high = min(low + 1, len(ordered) - 1)
    return ordered[low] + (ordered[high] - ordered[low]) * (position - low)

def score(plan, assignments=None):
    guests = [g for g in plan.get('guests', []) if g.get('rsvp', 'confirmed') == 'confirmed']
    assignments = assignments if assignments is not None else plan.get('approved', {})
    table_for_chair = {c['id']: t['id'] for t in plan.get('tables', []) for c in t.get('chairs', [])}
    tags = {g['id']: {str(v).strip().casefold() for v in g.get('interests', []) if str(v).strip()} for g in guests}
    usable = [g['id'] for g in guests if tags[g['id']]]
    df = Counter(tag for gid in usable for tag in tags[gid])
    weights = {tag: log((1 + len(usable)) / (1 + count)) + 1 for tag, count in df.items()}
    norms = {gid: sqrt(sum(weights[tag] ** 2 for tag in tags[gid])) for gid in usable}
    raw, evidence = {}, {}
    for index, left in enumerate(usable):
        for right in usable[index + 1:]:
            pair = tuple(sorted((left, right)))
            shared = tags[left] & tags[right]
            raw[pair] = sum(weights[tag] ** 2 for tag in shared) / (norms[left] * norms[right])
            evidence[pair] = sorted(shared)
    p90 = percentile(list(raw.values()), .9)
    scale = .6 / p90 if p90 else 1
    similarities = {pair: min(1, value * scale) for pair, value in raw.items()}
    threshold = percentile(list(similarities.values()), .7)
    tables = defaultdict(list)
    for gid, cid in assignments.items():
        if gid in tags and cid in table_for_chair: tables[table_for_chair[cid]].append(gid)
    fits, isolated = {}, []
    for g in guests:
        gid = g['id']; table = table_for_chair.get(assignments.get(gid))
        if gid not in norms:
            fits[gid] = {'status':'insufficient_evidence', 'fit':None, 'closestGuestId':None, 'sharedTags':[]}
            continue
        if table is None:
            fits[gid] = {'status':'unseated', 'fit':None, 'closestGuestId':None, 'sharedTags':[]}
            continue
        mates = [other for other in tables.get(table, []) if other != gid and other in norms]
        scores = [(similarities[tuple(sorted((gid, other)))], other) for other in mates]
        closest = max(scores, default=None)
        fit = sum(value for value, _ in scores) / len(scores) if scores else None
        available = [similarities[tuple(sorted((gid, other)))] for other in usable if other != gid]
        qualifies = lambda value: value > 0 and threshold is not None and value >= threshold
        if not available: state = 'insufficient_evidence'
        elif closest and qualifies(closest[0]): state = 'connected'
        elif any(qualifies(value) for value in available): state = 'possible_match_elsewhere'
        else: state = 'no_qualifying_match_in_data'
        if state in ('possible_match_elsewhere', 'no_qualifying_match_in_data'): isolated.append(gid)
        fits[gid] = {'status':state, 'fit':fit, 'closestGuestId':closest[1] if closest else None, 'sharedTags':evidence[tuple(sorted((gid, closest[1])))] if closest else []}
    cohesion = {}
    for table, members in tables.items():
        pairs = [similarities[tuple(sorted((a, b)))] for i, a in enumerate(members) for b in members[i+1:] if a in norms and b in norms]
        cohesion[table] = sum(pairs) / len(pairs) if pairs else None
    known_fits = [v['fit'] for v in fits.values() if v['fit'] is not None]
    known_cohesion = [v for v in cohesion.values() if v is not None]
    avoidable = sum(1 for v in fits.values() if v['status'] == 'possible_match_elsewhere') / len(usable) if usable else None
    social_score = .6 * min(known_fits) + .4 * (sum(known_cohesion)/len(known_cohesion)) - avoidable if known_fits and known_cohesion and avoidable is not None else None
    return {'guestFit': fits, 'tableCohesion': cohesion, 'socialScore': social_score, 'isolationThreshold': threshold, 'profileCoverage': len(usable) / len(guests) if guests else 0, 'isolatedGuestIds': isolated, 'baseline': None, 'notice': 'Scores use planner-entered tags only; missing evidence remains unknown.'}
