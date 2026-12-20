"""One guest-list graph per upload. Edges use zero-based guest indices on disk.

The document owns an ordered array of guest nodes. Its stable order gives each
guest a distinct chat reference even when two names and families are identical.
"""
import re
import unicodedata

try:
    from .identity import fold, resolve, sound
    from . import retrieval
except ImportError:
    from identity import fold, resolve, sound
    import retrieval

MAX_CONTEXT = 80
MAX_SOURCES = 8


def _normalize(text):
    # Keep Devanagari vowel signs and row references intact.
    text = unicodedata.normalize('NFKC', text).casefold()
    return re.sub(r'[^\w@\u0900-\u097f]+', ' ', text).strip()


def build_graph(guests):
    """Store only the fields needed for seating, without arbitrary file metadata."""
    nodes, families, family_ids = [], [], {}
    rsvp = {'confirmed': [], 'pending': [], 'declined': []}
    needs = {'wheelchair': [], 'warmRequired': [], 'highchair': []}
    for i, guest in enumerate(guests):
        label = guest.get('family', '').strip()
        family = None
        if label:
            key = _normalize(label)
            if key not in family_ids:
                family_ids[key] = len(families)
                families.append({'name': label, 'members': []})
            family = family_ids[key]
            families[family]['members'].append(i)
        status = guest.get('rsvp', 'pending')
        rsvp[status].append(i)
        for need, members in needs.items():
            if guest.get(need):
                members.append(i)
        node = {'name': guest['name'], 'family': family, 'rsvp': status,
                'sourceRow': guest.get('sourceRow', i + 1)}
        if guest.get('sourcePage'):
            node['sourcePage'] = guest['sourcePage']
        external = str(guest.get('externalId') or '').strip()[:40]
        if external:
            node['externalId'] = external  # the list's own guest ID, such as G398
        for field, allowed in (('side', ('bride', 'groom', 'both')), ('relation', None)):
            value = str(guest.get(field) or '').strip()[:80]
            if value and (allowed is None or value in allowed):
                node[field] = value
        aliases = [a.strip() for a in guest.get('aliases') or [] if isinstance(a, str) and a.strip()][:10]
        if aliases:
            node['aliases'] = aliases
        nodes.append(node)
    graph = {'version': 1, 'guests': nodes, 'families': families, 'rsvp': rsvp, 'needs': needs}
    return retrieval.attach(graph)


def _guest(graph, i):
    node = graph['guests'][i]
    family = node['family']
    return {**node, 'ref': f'@{i+1}',
            'family': graph['families'][family]['name'] if family is not None else ''}


DEVANAGARI = re.compile('[\u0900-\u097f]')


def _key(text, by_sound):
    """Latin letters without accents. By sound only for Indic script, whose transliteration is lossy:
    राज घोष meets Raj Ghosh, but a typed "Raj Gosh" is a different spelling and gets a suggestion."""
    words = fold(text).split()
    return tuple(sound(w) for w in words) if by_sound else tuple(words)


def _mentions(graph, query):
    """Prefer an exact phrase over a first name or family inside it."""
    by_sound = bool(DEVANAGARI.search(query))
    words = list(_key(query, by_sound))
    vocabulary = set(words)
    candidates = {}
    lengths = set()

    def match(label, kind, index):
        parts = _key(label, by_sound)
        if not parts or parts[0] not in vocabulary or len(parts) > len(words):
            return
        lengths.add(len(parts))
        candidates.setdefault(parts, []).append((kind, index))

    for i, node in enumerate(graph['guests']):
        match(node['name'], 'guest', i)
        parts = node['name'].split()
        if len(parts) > 1 and parts[0].casefold() not in ('guest', 'person'):
            match(parts[0], 'guest', i)
        for alias in node.get('aliases', ()):
            match(alias, 'guest', i)
    for i, family in enumerate(graph['families']):
        match(family['name'], 'family', i)
        match(family['name'] + 's', 'family', i)

    people, families = set(), set()
    start = 0
    lengths = sorted(lengths, reverse=True)
    while start < len(words):
        for length in lengths:
            if start + length > len(words):
                continue
            phrase = tuple(words[start:start+length])
            if phrase in candidates:
                # Keep all matches for the phrase so duplicates remain ambiguous.
                for kind, index in candidates[phrase]:
                    (people if kind == 'guest' else families).add(index)
                candidates[phrase] = []
                start += length
                break
        else:
            start += 1
    ids = {}
    for i, node in enumerate(graph['guests']):
        if node.get('externalId'):
            ids.setdefault(node['externalId'].casefold(), i)
    for word in query.split():
        if word in ids:
            people.add(ids[word])
    for number in re.findall(r'@(\d{1,5})\b', query):
        if 1 <= int(number) <= len(graph['guests']):
            people.add(int(number) - 1)
    return people, families


def _filters(graph, query):
    groups = []
    statuses = []
    query = re.sub(r'\bnot (?:attending|coming)\b', 'declined', query)
    query = re.sub(r'\bnot confirmed\b', 'pending', query)
    for pattern, category in [(r'confirmed|attending|coming|accepted', 'confirmed'),
                              (r'declined|declines|regrets', 'declined'),
                              (r'pending|awaiting|unconfirmed', 'pending')]:
        if re.search(rf'\b({pattern})\b', query):
            statuses.extend(graph['rsvp'][category])
            groups = [statuses]
    needs = graph['needs']
    if re.search(r'\b(wheelchairs?|accessibility|accessible)\b', query):
        groups.append(needs['wheelchair'])
    if re.search(r'\b(warm|warmth|heaters?|heating)\b', query):
        groups.append(needs['warmRequired'])
    if re.search(r'\bhigh ?chairs?\b', query):
        groups.append(needs.get('highchair', []))
    if re.search(r'\b(special needs|accommodations|seating needs)\b', query):
        groups.append(needs['wheelchair'] + needs['warmRequired'] + needs.get('highchair', []))
    return groups


def _selection(graph, query, history, *, question):
    people, families = _mentions(graph, query)
    ids = set()
    if not people and not families and re.search(r'\b(them|their|they|those|him|her|he|she|these)\b', query):
        for turn in reversed(history):
            if turn.get('role') == 'user':
                previous = _normalize(turn['text'])
                ids, _, _ = _selection(graph, previous, [], question=True)
                if len(ids) == 1:
                    people.update(ids)
                break
    if re.search(r'\b(family|household|relatives)\b', query):
        for i in people:
            family = graph['guests'][i]['family']
            if family is not None:
                families.add(family)
    ids.update(people)
    for family in families:
        ids.update(graph['families'][family]['members'])
    if families and people and re.search(r'\b(besides|except|other than|apart from|excluding)\b', query):
        ids -= people  # "Who else belongs to F112 besides Riya Sharma?"
        people = set()

    groups = _filters(graph, query)
    # "Seat Priya near a heater" describes a new preference. Do not discard
    # Priya because the source did not already flag her as requiring warmth.
    filter_request = question or (re.search(r'\b(guests?|people|users|everyone|those|anyone)\b', query)
                                  and re.search(r'\b(seat|move|place|separate|together|apart)\b', query))
    if groups and filter_request and (not ids or (question and (families or not people))):
        ids = set.intersection(ids or set(groups[0]), *groups)
    return ids, people, families


def retrieve(graph, text, history):
    """Find the requested guests and their named groups for the seating model."""
    ids, people, families = _selection(graph, _normalize(text), history, question=False)
    found = []
    if len(people) > 1 and not families:
        found = [f for f in suggestions(graph, text, min_words=2) if int(f['ref'][1:]) - 1 in people]
    elif not ids:
        found = suggestions(graph, text)
    if found:
        names = ' or '.join(f'{s["name"]} ({s["ref"]})' for s in found)
        raise ValueError(f'I couldn’t find “{found[0]["heard"]}” on the list. Did you mean {names}?')
    if len(ids) > MAX_CONTEXT:
        raise ValueError('That group is too large for one instruction. Please name a smaller group or use guest references.')
    return [_guest(graph, i) for i in sorted(ids)]


def _reply(graph, message, ids):
    sources = []
    matches = sorted(ids)
    for i in matches[:MAX_SOURCES]:
        node = graph['guests'][i]
        source = {'ref': f'@{i+1}', 'row': node['sourceRow']}
        if 'sourcePage' in node:
            source['page'] = node['sourcePage']
        sources.append(source)
    return {'status': 'answer', 'message': message, 'sources': sources, 'graphMatches': matches}


def _summary(graph, query):
    if 'families' in query:
        families = graph['families']
        names = ', '.join(f['name'] for f in families[:MAX_SOURCES])
        message = f'I found {len(families)} named families.'
        if names:
            message += f' {"The first few are " if len(families) > MAX_SOURCES else ""}{names}.'
        return _reply(graph, message, [i for f in families for i in f['members']])
    n = len(graph['guests'])
    counts = ', '.join(f'{len(members)} {label}' for label, members in graph['rsvp'].items())
    needs = graph['needs']
    message = (f'I found {n} {"guest" if n == 1 else "guests"}. {counts}. '
               f'Wheelchair spaces requested for {len(needs["wheelchair"])}, warmth for {len(needs["warmRequired"])}.')
    return _reply(graph, message, range(n))


COMMON = set('who what which how many much is are has have did does do list show tell find me my the a an of in on at for to '
             'and or with near from guest guests family families household relatives please can could you seat move put '
             'place table tables chair chairs together apart separate keep his her their them they she he it rsvp '
             'confirmed pending declined coming attending needs need wheelchair warmth heater summary summarise summarize '
             'count give check where sit sitting seated not no yes s'.split())


def suggestions(graph, text, limit=3, min_words=1):
    """Close-but-not-exact names for a phrase nobody on the list matches. Never acted on without a yes."""
    # A word may be a name when typed like one: capitalised, or in an Indian script. Lowercase words
    # count only beside a known name part, as in "raj gosh"; "sure" alone never becomes Suresh.
    parts = {w for node in graph['guests'] for w in fold(node['name']).split()}
    words, named = [], []
    for match in re.finditer(r"(?:[^\W\d_]|[\u0900-\u097f])+", unicodedata.normalize('NFC', text)):
        raw = match.group()
        # Every sentence starts with a capital, so that one is no evidence of a name.
        opens = not text[:match.start()].strip() or text[:match.start()].rstrip()[-1] in '.!?\n'
        for w in fold(raw).split():
            if w not in COMMON:
                words.append(w)
                named.append((raw[0].isupper() and not opens) or bool(DEVANAGARI.search(raw)) or w in parts)
    found = {}
    for size in [n for n in (3, 2, 1) if n >= min_words]:
        for start in range(len(words) - size + 1):
            window = named[start:start + size]
            if not (all(window) if size == 1 else any(window)):
                continue
            phrase = ' '.join(words[start:start + size])
            result = resolve(phrase, graph['guests'], limit=limit)
            if result['status'] == 'suggest':
                for c in result['candidates']:
                    found.setdefault(c['index'], (c['score'], phrase))
        if found:
            break
    ranked = sorted(found.items(), key=lambda item: (-item[1][0], item[0]))[:limit]
    return [{'ref': f'@{i+1}', 'name': graph['guests'][i]['name'], 'heard': phrase, 'score': score}
            for i, (score, phrase) in ranked]


def _suggest_reply(graph, found):
    names = ' or '.join(f'{s["name"]} ({s["ref"]})' for s in found)
    reply = _reply(graph, f'I couldn’t find “{found[0]["heard"]}” on the list. Did you mean {names}?', [])
    reply['suggestions'] = found
    return reply


def answer(graph, text, history):
    """Answer read-only roster questions locally. Leave seating edits to the planner."""
    query = _normalize(text)
    if re.search(r'\b(tables?|chairs?|together|apart|move|separate|arrange|add|remove|include|exclude)\b', query):
        return None
    if not re.match(r'^(?:(?:please|can you|could you) )?(?:who|whom|whose|what|where|which|how many|is|are|has|did|does|do|list|show|tell|find|summari[sz]e|summary|count|give|check)\b', query):
        return None
    ids, people, families = _selection(graph, query, history, question=True)
    filtered = bool(_filters(graph, query))
    if len(people) > 1 and not families:
        # "Raj Gosh": the first name fits several, the whole phrase is close to one.
        close = [f for f in suggestions(graph, text, min_words=2) if int(f['ref'][1:]) - 1 in people]
        if close:
            return _suggest_reply(graph, close)
    if not ids and not filtered and not families and not people:
        found = retrieval.lookup(graph, text)
        related = found['guests']
        if related:
            rows = [_guest(graph, i) for i in related[:MAX_SOURCES]]
            names = ', '.join(f'{g["name"]} ({g["ref"]})' for g in rows)
            more = f' and {len(related) - len(rows)} more' if len(related) > len(rows) else ''
            reply = _reply(graph, f'{len(related)} {"guest matches" if len(related) == 1 else "guests match"} '
                                  f'by name, family, side, relationship or seating need: {names}{more}.', related)
            reply['retrieval'] = 'hybrid'
            if found['corrected']:
                reply['message'] = 'Reading ' + ', '.join(f'“{a}” as “{b}”' for a, b in found['corrected'].items()) + '. ' + reply['message']
                reply['corrected'] = found['corrected']
            return reply
        about_people = retrieval.explain(text)['concepts'] or re.search(r'\b(guests?|people|persons?|relatives?|cousins?)\b', query)
        if about_people and re.match(r'^(?:(?:please|can you|could you) )?(?:who|whom|list|show|find)\b', query) \
                and not suggestions(graph, text):
            return _reply(graph, 'No guests match those details in the uploaded list.', [])
        found = suggestions(graph, text)
        if found:
            return _suggest_reply(graph, found)
    if not ids and not filtered and not re.search(r'\b(guests?|people|list|roster|pdf|rsvps?|families|family|household)\b|@\d+', query):
        return None
    if not people and not families and (re.match(r'^(?:is|does|did|has) (?!anyone\b|there\b)', query)
                                       or re.search(r'\b(family|household)\b|@\d+', query)):
        found = suggestions(graph, text)
        if found:
            return _suggest_reply(graph, found)
        return _reply(graph, 'I couldn’t match that name or family. Try the full name or a guest reference like @3.', [])
    if not ids and not filtered and not families:
        if re.search(r'\b(list|show|who)\b.*\b(names|guests)\b', query):
            ids = range(len(graph['guests']))
        else:
            return _summary(graph, query)
    if not ids:
        return _reply(graph, 'No guests match those details in the uploaded list.', [])
    if len(people) == 1 and not families:
        i = next(iter(people))
        guest = _guest(graph, i)
        message = f'{guest["name"]} ({guest["ref"]}) is {guest["rsvp"]}.'
        if guest.get('externalId'):
            message += f' Guest ID {guest["externalId"]}.'
        if re.search(r'\b(family|household|relatives)\b', query):
            message += ' No family is listed for this guest.'
        needs = []
        if i in graph['needs']['wheelchair']:
            needs.append('a wheelchair space')
        if i in graph['needs']['warmRequired']:
            needs.append('warmth')
        if i in graph['needs'].get('highchair', []):
            needs.append('a highchair')
        if guest['family']:
            message += f' They’re in the {guest["family"]} family.'
        if needs:
            message += ' The list requests ' + ' and '.join(needs) + '.'
        elif re.search(r'\b(needs?|wheelchairs?|warmth|heaters?)\b', query):
            message += ' No seating needs are marked for this guest.'
        return _reply(graph, message, ids)

    rows = [_guest(graph, i) for i in sorted(ids)[:MAX_SOURCES]]
    names = ', '.join(f'{g["name"]} ({g["ref"]})' for g in rows)
    if len(people) > 1 and not families:
        message = f'I found several matches. Which guest did you mean? {names}.'
    else:
        suffix = f' and {len(ids) - len(rows)} more' if len(ids) > len(rows) else ''
        family = graph['families'][next(iter(families))]['name'] if len(families) == 1 else None
        group = f' in the {family} family' if family else ''
        message = f'I found {len(ids)} {"guest" if len(ids) == 1 else "guests"}{group}. {names}{suffix}.'
    return _reply(graph, message, ids)
