"""Common seating edits that don't need a language model."""
import re


ZONE = r'(front|back|left|right|center|all)(?: row| side)?'


def _reply(line, question):
    if 'pending' in question and 'include' in question and line in ('yes', 'no'):
        return {'includePending': line == 'yes'}
    if question.startswith('how many') and re.fullmatch(r'\d{1,5}', line):
        for phrase, field in [('each table', 'size'), ('per table', 'size'),
                              ('tables across', 'columns'), ('tables', 'tableCount'),
                              ('people', 'count'), ('seats', 'count'), ('guests', 'count')]:
            if phrase in question:
                return {field: int(line)}
    if question.startswith(('where are', 'which tables have')):
        devices = [d for d in ('heaters', 'fans') if d in question]
        if devices and line in ('none', 'neither', 'skip both', 'no'):
            return {d: [] for d in devices}
        if len(devices) == 1:
            if match := re.fullmatch(ZONE, line):
                return {devices[0]: [match[1]]}
            if match := re.fullmatch(r'(?:table )?(\d{1,5})', line):
                return {devices[0]: [int(match[1])]}


def _clause(line):
    if line in ('include pending', 'include pending rsvps', 'confirmed only', 'exclude pending'):
        return {'includePending': line.startswith('include')}
    if match := re.fullmatch(r'no (heaters?|fans?)', line):
        return {match[1].rstrip('s') + 's': []}
    if match := re.fullmatch(r'(heaters?|fans?) (?:at |in |on )?(?:the )?' + ZONE, line):
        return {match[1].rstrip('s') + 's': [match[2]]}
    if match := re.fullmatch(r'(heaters?|fans?) (?:at |on )?table #?(\d{1,5})', line):
        return {match[1].rstrip('s') + 's': [int(match[2])]}
    if match := re.fullmatch(r'(?:tables? of|table size) (\d{1,5})', line):
        return {'size': int(match[1])}
    if match := re.fullmatch(r'(?:i need |we have |seat |plan for )?(\d{1,5}) (?:guests?|people|seats?|chairs?)', line):
        return {'count': int(match[1])}
    if match := re.fullmatch(r'(\d{1,5}) tables?(?: (?:of|with) (\d{1,5})(?: chairs| guests| seats)?(?: each)?)?', line):
        return {'tableCount': int(match[1]), **({'size': int(match[2])} if match[2] else {})}
    if match := re.fullmatch(r'(\d{1,5}) (?:guests? |people |seats? |chairs? )?(?:per|at each) table', line):
        return {'size': int(match[1])}


def _rule(line, state, candidates):
    table = None
    if match := re.fullmatch(r'(?:move|seat|put) (.+) (?:to|at|on) table #?(\d{1,5})', line):
        subject, kind, table = match[1], 'fixed_table', int(match[2])
    elif match := re.fullmatch(r'(?:seat |keep |put )?(.+) (together|apart)', line):
        subject, kind = match.groups()
    else:
        return None

    family = re.fullmatch(r'(?:the )?(.+) family', subject)
    if family or subject == 'them':
        members = [g for g in candidates if not family or g.get('family', '').casefold() == family[1]]
        if any(g.get('rsvp') == 'pending' for g in members) and 'includePending' not in state:
            return {'question': 'Should I include pending RSVPs? Please confirm, then repeat the family request.'}
        members = [g for g in members if g.get('rsvp') != 'declined'
                   and (g.get('rsvp') != 'pending' or state.get('includePending'))]
    else:
        members = []
        for label in subject.split(' and '):
            matches = [g for g in candidates if label in (g['name'].casefold(), g.get('ref'))]
            if len(matches) != 1:
                return None
            if matches[0].get('rsvp') == 'declined':
                return {'question': 'A guest in this request declined. Which attending guest should I seat instead?'}
            if matches[0].get('rsvp') == 'pending' and state.get('includePending') is False:
                return {'question': 'A guest in this request is pending. Should I include pending RSVPs?'}
            members.append(matches[0])

    guests = [g.get('ref') or g['name'] for g in members]
    if not guests or len(set(guests)) != len(guests):
        return None
    if (kind == 'together' and len(guests) < 2) or (kind == 'apart' and len(guests) != 2):
        return None
    # A move supersedes the previous table only for the people being moved.
    # Keep independent relationship rules and the rest of any group booking.
    # A previous model edit may have used a full name instead of its row reference.
    aliases = {g['name']: g['ref'] for g in members if g.get('ref')
               and sum(c['name'] == g['name'] for c in candidates) == 1}
    rules = []
    for old in state.get('rules', []):
        if old['type'] == kind == 'fixed_table':
            rest = [g for g in old['guests'] if aliases.get(g, g) not in guests]
            if rest:
                rules.append({**old, 'guests': rest})
        elif (table is not None or old['type'] == 'fixed_table'
              or {aliases.get(g, g) for g in old['guests']} != set(guests)):
            rules.append(old)
    rules.append({'type': kind, 'guests': guests, **({'table': table} if table is not None else {})})
    return {'rules': rules}


def parse(text, state, history, candidates):
    """Return a complete patch or defer the whole instruction to the interpreter."""
    line = ' '.join(text.casefold().split()).removeprefix('please ').rstrip('.!')
    question = next((t['text'].casefold() for t in reversed(history) if t['role'] == 'assistant'), '')
    spaces = re.fullmatch(r'wheelchair spaces? (?:at|on) tables? (.+)', line)
    if spaces or (question.startswith('which tables') and 'wheelchair' in question):
        numbers = spaces[1] if spaces else re.sub(r'^tables? ', '', line)
        if re.fullmatch(r'\d{1,5}(?:(?:, ?| and )\d{1,5})*', numbers):
            # Each occurrence reserves one space, including repeated table numbers.
            return {'accessible': [int(n) for n in re.findall(r'\d+', numbers)]}
    if reply := _reply(line, question):
        return reply
    if candidates and (rule := _rule(line, state, candidates)):
        return rule

    line = re.sub(r'^(?:use|make it) ', '', line)
    line = re.sub(r'(?<=\d),(?=\d{3}\b)', '', line)
    line = re.sub(r'\bno (heaters?|fans?) (?:or|and) (heaters?|fans?)\b', r'no \1, no \2', line)
    changes = {}
    for clause in re.split(r'[,;]\s*(?:and )?| and ', line):
        patch = _clause(clause)
        if not patch or changes.keys() & patch.keys():
            return None
        changes.update(patch)
    return changes
