"""Seating instructions to typed rules without a language model.

Covers the nine solver rule types (fixed_table, head_table, together, apart, separate, distribution, role,
proximity, precedence), guest needs, rule removal and replacement, negation, required and preferred
wording, several instructions in one message, pronouns, and Hinglish or Devanagari phrasing.
Names are matched against the supplied guest list only. A name that is missing, partial or shared by
several guests is never guessed: it goes to unresolved with the candidates, and its instruction is not
turned into a rule. Output is a proposal for review, in the shape the model interpreter returns.
"""
import re
import unicodedata

try:
    from .identity import fold, resolve, sound
except ImportError:
    from identity import fold, resolve, sound

WORD = r"(?:[^\W_]|[\u0900-\u097f])+"  # \w alone splits Devanagari at its vowel signs

RULE_TYPES = ('fixed_table', 'head_table', 'together', 'apart', 'separate', 'distribution', 'role', 'proximity', 'precedence')
DEVANAGARI = re.compile('[ऀ-ॿ]')

# Hinglish and transliterated Hindi, compared by sound so spellings vary freely. Each maps to English words.
HINGLISH = {
    'saath': 'together', 'sath': 'together', 'sathh': 'together', 'alag': 'apart', 'alagh': 'apart', 'door': 'far from',
    'duur': 'far from', 'paas': 'near', 'pass': 'near', 'nazdeek': 'near', 'nazdik': 'near', 'kareeb': 'near',
    'bithao': 'seat', 'bithaao': 'seat', 'bithana': 'seat', 'baithao': 'seat', 'baithana': 'seat', 'bitha': 'seat',
    'bithaiye': 'seat', 'rakho': 'keep', 'rakhna': 'keep', 'rakhiye': 'keep', 'mat': 'not', 'nahi': 'not', 'nahin': 'not',
    'na': 'not', 'zaroor': 'must', 'zarur': 'must', 'jaroor': 'must', 'aur': 'and', 'ya': 'or', 'mez': 'table',
    'sabse': 'most', 'pehle': 'before', 'baad': 'after', 'hatao': 'remove', 'hata': 'remove', 'mita': 'remove',
    'chahiye': 'needs', 'chahie': 'needs', 'garmi': 'warmth', 'dadi': 'grandparent', 'dada': 'grandparent',
    'nani': 'grandparent', 'nana': 'grandparent', 'bacche': 'children', 'bachche': 'children', 'bachon': 'children',
    'baccho': 'children', 'manch': 'stage', 'dulhan': 'bride', 'dulha': 'groom', 'ladkiwale': 'bride side',
    'ladkewale': 'groom side', 'unhe': 'them', 'unko': 'them', 'inhe': 'them', 'inko': 'them', 'wahan': 'there',
    'wahin': 'there', 'har': 'every', 'balki': 'instead', 'jagah': 'instead', 'tebal': 'table', 'tebul': 'table',
    'garam': 'warm', 'garm': 'warm', 'andar': 'within',
    # Marathi
    'aani': 'and', 'ani': 'and', 'vegvegalyaa': 'apart', 'vegvegalya': 'apart', 'vegle': 'apart', 'vegla': 'apart',
    'basvaa': 'seat', 'basva': 'seat', 'basava': 'seat', 'teblaanvar': 'table', 'teblavar': 'table', 'tebalavar': 'table', 'bheetar': 'within', 'parivaar': 'family', 'parivar': 'family', 'gharwale': 'family',
}
HINGLISH_SOUND = {sound(k): v for k, v in HINGLISH.items()}
DROP = {sound(w) for w in 'ko ke ki ka se par pe mein me main bhi ji please kripya ek hi yaannaa yanna yana'.split()}
# Hindi particles dropped in Latin script too; "par", "me" and "main" are also English words, so only in Devanagari.
PARTICLES = set('ko ke ki ka se pe mein bhi ji kripya'.split())
PREFERRED = r'\b(if possible|possibly|prefer|preferably|preferred|ideally|try to|try and|would be nice|would like|if you can|where possible|ho sake|koshish|nice to have|optional|if there is room)\b'
REQUIRED = r'\b(must|have to|has to|always|need to|needs to|required|mandatory|definitely|make sure)\b'
NEGATION = r'\b(not|never|no|dont|don t|do not|shouldn t|should not|avoid|nobody|without)\b'
PRONOUN = r'\b(them|they|their|him|her|he|she|those two|both of them|the same people|all (?:three|four|five|of them)|the three of them)\b'
NUMBERS = {w: i for i, w in enumerate('zero one two three four five six seven eight nine ten eleven twelve'.split())}
GROUPS = {
    'child': r'\b(kids?|children|child|infants?|babies|baby|toddlers?)\b',
    'elder': r'\b(elders?|elderly|seniors?|grandparents?|older guests)\b',
    'wheelchair': r'\b(wheelchair users?|guests? (?:in|using|with) wheelchairs?|wheelchair guests?)\b',
    'warmth': r'\b(guests? who (?:need|feel) (?:warmth|the cold)|guests? needing warmth|cold-sensitive guests?)\b',
    'bride': r'\b(bride s side|brides side|bride side|bride s family|bride s guests)\b',
    'groom': r'\b(groom s side|grooms side|groom side|groom s family|groom s guests)\b',
    'veg': r'\b(vegetarians?|veg guests?)\b',
}
AMENITY_WORDS = {'stage': 'stage mandap manch', 'bar': 'bar', 'dj': 'dj music speakers speaker', 'dance': 'dance floor dancefloor',
                 'entrance': 'entrance entry door gate exit', 'washroom': 'washroom washrooms toilet toilets restroom restrooms bathroom',
                 'heater': 'heater heaters', 'buffet': 'buffet food counter', 'kitchen': 'kitchen'}


def canonical(text, keep=frozenset()):
    """Fold to Latin, map Hinglish words to English, drop particles. Keeps @references and digits.
    Words in `keep` (confirmed nicknames on this roster, such as Dadi) stay as written."""
    out = []
    for raw in re.findall(r"@\d+|" + WORD + r"(?:'" + WORD + r")?", unicodedata.normalize('NFC', text)):
        if raw.startswith('@'):
            out.append(raw)
            continue
        for w in fold(raw.replace("'", ' ')).split():
            key = sound(w)
            if w in keep:
                out.append(w)
                continue
            if w in PARTICLES:
                continue
            if DEVANAGARI.search(raw) or w in HINGLISH or (key in HINGLISH_SOUND and w not in ('pass', 'door', 'na', 'ya', 'har')):
                if key in DROP:
                    continue
                if key in HINGLISH_SOUND:
                    out.extend(HINGLISH_SOUND[key].split())
                    continue
            out.append(w)
    return ' '.join(out)


def clauses(text):
    """One instruction each. Splits at sentence ends and at "and"/"also"/"then" that start a new instruction."""
    verbs = r'(?:seat|sit|put|place|keep|move|make|don t|do not|never|no|remove|delete|drop|cancel|add|give|spread|distribute|split|avoid|let|match|bithao|rakho|hatao)'
    # A second wish about the same guest: "must be warm and should preferably be near the entrance",
    # "within five metres of the stage, away from the DJ".
    carry = r'(?:should|must|preferably|ideally)\b'
    parts = re.split(r'(?:[.;!?\n]+|,\s*(?:and\s+)?(?=' + verbs + r'\b)|,\s*(?:and\s+)?(?=(?:away from|far from|not near)\b)'
                     r'|\s+(?:and|also|then|aur|phir)\s+(?=(?:also\s+)?' + verbs + r'\b)|\s+and\s+(?=' + carry + r'))',
                     text.strip(), flags=re.I)
    return [p.strip(' ,') for p in parts if p and p.strip(' ,')]


class Context:
    def __init__(self, guests, tables, amenities, venue, rules):
        self.guests = [g for g in guests if g.get('id') and g.get('name')]
        self.tables = tables
        self.amenities = amenities
        self.venue = venue or {}
        self.rules = rules
        self.last_guests = []
        self.last_table = None
        # Organizer-confirmed nicknames on this event's roster only.
        self.keep = frozenset(w for g in self.guests for a in g.get('aliases') or [] if isinstance(a, str) for w in fold(a).split())


def _number(word):
    return int(word) if word.isdigit() else NUMBERS.get(word)


def find_guests(words, ctx, devanagari):
    """Greedy longest-first spans. Returns mentions [(start, end, ids, kind)] and problems [(text, candidates)]."""
    mentions, problems, i = [], [], 0
    by_sound = devanagari
    keys = []
    for g in ctx.guests:
        labels = [g['name']] + list(g.get('aliases') or [])
        keys.append([tuple(sound(w) if by_sound else w for w in fold(label).split()) for label in labels])
    families = {}
    for g in ctx.guests:
        for label in {g.get('family') or '', fold(g['name']).split()[-1] if len(fold(g['name']).split()) > 1 else ''}:
            if label:
                families.setdefault(tuple(sound(w) if by_sound else w for w in fold(label).split()), set()).add(g['id'])
    tokens = [sound(w) if by_sound else w for w in words]
    while i < len(words):
        if words[i].startswith('@') and words[i][1:].isdigit():
            n = int(words[i][1:])
            if 1 <= n <= len(ctx.guests):
                mentions.append((i, i + 1, [ctx.guests[n - 1]['id']], 'guest'))
            else:
                problems.append((words[i], []))
            i += 1
            continue
        hit = None
        for size in (4, 3, 2, 1):
            span = tuple(tokens[i:i + size])
            if len(span) < size:
                continue
            full = [ctx.guests[k]['id'] for k, labels in enumerate(keys) if span in labels]
            if full:
                hit = (size, full, 'guest')
                # "Neha's family", "Neha ki family", "family of Neha": everyone in that guest's family.
                after = words[i + size:i + size + 2]
                if len(full) == 1 and (after[:1] == ['family'] or after == ['s', 'family']):
                    family = next(g.get('family') for g in ctx.guests if g['id'] == full[0])
                    if family:
                        hit = (size + after.index('family') + 1, [g['id'] for g in ctx.guests if g.get('family') == family], 'family')
                break
            nxt = words[i + size] if i + size < len(words) else ''
            if nxt in ('family', 'families', 'parivar', 'household') and span in families:
                hit = (size + 1, sorted(families[span]), 'family')
                break
            if size == 1:
                first = [ctx.guests[k]['id'] for k, labels in enumerate(keys) if any(lab[:1] == span for lab in labels)]
                if first:
                    hit = (1, first, 'first')
        if hit:
            size, ids, kind = hit
            if kind == 'first' and len(ids) > 1:
                names = [g['name'] for g in ctx.guests if g['id'] in ids]
                problems.append((words[i], [{'id': g, 'name': n} for g, n in zip(ids, names)][:8]))
            elif kind == 'guest' and len(ids) > 1:
                problems.append((' '.join(words[i:i + size]), [{'id': g, 'name': next(x['name'] for x in ctx.guests if x['id'] == g)} for g in ids][:8]))
            else:
                mentions.append((i, i + size, ids, 'family' if kind == 'family' else 'guest'))
            i += size
            continue
        i += 1
    return mentions, problems


def unknown_names(clause, words, mentions, ctx, reported=()):
    """Capitalised words (not sentence-initial) that are no keyword and no guest: never invent them."""
    covered = {k for s, e, _, _ in mentions for k in range(s, e)}
    out = []
    raw_words = re.findall(r'[^\W\d_]+', clause)
    for n, raw in enumerate(raw_words[1:], 1):
        w = fold(raw)
        if w in reported:
            continue
        if raw[:1].isupper() and w and w not in KEYWORDS and not any(w == words[k] for k in covered) \
                and not any(fold(t.get('name', '')).find(w) >= 0 for t in ctx.tables + ctx.amenities):
            result = resolve(raw, ctx.guests)
            out.append((raw, [{'id': ctx.guests[c['index']]['id'], 'name': c['name']} for c in result['candidates']][:5]))
    return out


KEYWORDS = set('''seat sit put place keep move make dont do not never no remove delete drop cancel add give spread distribute split avoid
let table tables head main top high together apart separate away from near far next to with and or the a an at on in by of
for front back left right centre center middle stage bar dj dance floor entrance exit washroom toilet heater heaters buffet
kitchen please must always ideally preferably if possible try family families side bride groom kids children elders
grandparents seniors wheelchair warmth instead actually rule rules about them they their him her both also then i we my our
every each across among between closer than before after order photographers photographer priest pandit band staff
vendors vendor role within metres meters m it is are be should can could would like nice'''.split())


def groups(canon, ctx):
    """Guests named by a description: kids, elders, wheelchair users, a side, vegetarians, or a role."""
    found = []
    for name, pattern in GROUPS.items():
        for m in re.finditer(pattern, canon):
            if name == 'child':
                ids = [g['id'] for g in ctx.guests if g.get('type') in ('child', 'infant')]
            elif name == 'elder':
                ids = [g['id'] for g in ctx.guests if re.search(r'grandparent|grand(?:mother|father)|elder|senior|dadi|nani', (g.get('relation') or '').lower())
                       or g.get('elder') or (isinstance(g.get('age'), (int, float)) and g['age'] >= 65)]
            elif name == 'wheelchair':
                ids = [g['id'] for g in ctx.guests if g.get('wheelchair')]
            elif name == 'warmth':
                ids = [g['id'] for g in ctx.guests if g.get('warmRequired')]
            elif name in ('bride', 'groom'):
                ids = [g['id'] for g in ctx.guests if g.get('side') == name]
            else:
                ids = [g['id'] for g in ctx.guests if re.search(r'\b(veg|vegetarian|jain|vegan)\b', (g.get('meal') or g.get('dietary') or '').lower())
                       and 'non' not in (g.get('meal') or '').lower()]
            found.append((m.start(), ids, name))
    roles = {fold(g['role']) for g in ctx.guests if g.get('role')}
    for role in roles:
        for m in re.finditer(r'\b' + re.escape(role) + r's?\b', canon):
            found.append((m.start(), [g['id'] for g in ctx.guests if fold(g.get('role') or '') == role], 'role:' + role))
    return sorted(found, key=lambda f: f[0])


def table_refs(canon, ctx):
    refs = []
    for m in re.finditer(r'\btables? ((?:(?:#?\d+|' + '|'.join(NUMBERS) + r')\b(?:\s*(?:,|and|or|to|-)\s*|\s+(?=\d))?)+)', canon):
        nums = [_number(w) for w in re.findall(r'\d+|' + '|'.join(NUMBERS), m.group(1))]
        if re.search(r'\d+\s*(?:to|-)\s*\d+', m.group(1)) and len(nums) == 2:
            nums = list(range(nums[0], nums[1] + 1))
        for n in nums:
            refs.append(('number', n))
    for m in re.finditer(r'\bt(\d{1,3})\b', canon):  # "T8", as tables are often labelled
        refs.append(('number', int(m.group(1))))
    for t in ctx.tables:
        name = fold(t.get('name', ''))
        if name and not re.fullmatch(r'(?:table )?\d+', name) and re.search(r'\b' + re.escape(name) + r'\b', canon):
            refs.append(('id', t['id']))
    ids = []
    for kind, value in refs:
        if kind == 'id':
            ids.append(value)
            continue
        match = [t for t in ctx.tables if fold(t.get('name', '')) in (f'table {value}', str(value), f't{value}')]
        if not match and 1 <= value <= len(ctx.tables):
            match = [ctx.tables[value - 1]]
        if match:
            ids.append(match[0]['id'])
        else:
            ids.append(None)
    return list(dict.fromkeys(ids))


def zone_tables(zone, ctx):
    width, height = float(ctx.venue.get('widthMetres') or 0), float(ctx.venue.get('heightMetres') or 0)
    placed = [t for t in ctx.tables if t.get('xMetres') is not None and t.get('yMetres') is not None]
    if not placed or not width or not height:
        return []
    test = {'front': lambda t: t['yMetres'] <= height / 3, 'back': lambda t: t['yMetres'] >= 2 * height / 3,
            'left': lambda t: t['xMetres'] <= width / 3, 'right': lambda t: t['xMetres'] >= 2 * width / 3,
            'centre': lambda t: width / 3 < t['xMetres'] < 2 * width / 3 and height / 3 < t['yMetres'] < 2 * height / 3}[zone]
    return [t['id'] for t in placed if test(t)]


def amenity_ref(canon, ctx):
    for a in ctx.amenities:
        label = fold(a.get('name') or a.get('type') or '')
        kind = fold(a.get('type') or '')
        words = {label, kind}
        for key, synonyms in AMENITY_WORDS.items():
            if key in label or key in kind:
                words.update(synonyms.split())
        for word in sorted(filter(None, words), key=len, reverse=True):
            if re.search(r'\b' + re.escape(word) + r'\b', canon):
                return a['id']
    return None


def parse(text, guests, tables=(), amenities=(), venue=None, rules=(), history=()):
    ctx = Context(list(guests), list(tables), list(amenities), venue, list(rules))
    out = {'status': 'review_required', 'provider': 'local', 'rules': [], 'guestNeeds': [], 'edits': [], 'unresolved': [], 'clauses': []}
    if not isinstance(text, str) or not text.strip() or len(text) > 10000:
        raise ValueError('Enter instructions up to 10,000 characters.')
    for clause in clauses(text):
        before = len(out['rules']) + len(out['guestNeeds']) + len(out['edits']) + len(out['unresolved'])
        _clause(clause, ctx, out)
        handled = out['clauses'] and out['clauses'][-1].get('intent')
        if len(out['rules']) + len(out['guestNeeds']) + len(out['edits']) + len(out['unresolved']) == before and not handled:
            out['unresolved'].append(f'I couldn’t turn “{clause[:120]}” into a seating rule. Rephrase it or add the rule by hand.')
    _contradictions(out, ctx)
    return out


def _contradictions(out, ctx):
    """Required together and required apart for the same guests cannot both hold: ask, propose neither."""
    def pairs(rule):
        if rule.get('type') == 'apart':
            return {frozenset(rule['guests'][:2])}
        if rule.get('type') == 'separate':
            return {frozenset((a, b)) for a in rule.get('guests', []) for b in rule.get('others', [])}
        return set()
    names = {g['id']: g['name'] for g in ctx.guests}
    clash = []
    required = [r for r in out['rules'] if r.get('mandatory', True)]
    existing = [r for r in ctx.rules if r.get('mandatory', True)]
    for together in [r for r in required + existing if r.get('type') == 'together']:
        members = set(together.get('guests', []))
        for apart in [r for r in required + existing if r.get('type') in ('apart', 'separate')]:
            if (together in required or apart in required) and any(p <= members for p in pairs(apart)):
                clash.append((together, apart))
    for together, apart in clash:
        both = sorted(set(together['guests']) & {g for p in pairs(apart) for g in p})
        who = ' and '.join(f'{names.get(g, g)} ({g})' for g in both)
        out['unresolved'].append(f'These conflict: {who} must sit together and at different tables. Which one do you want?')
        out.setdefault('conflicts', []).append({'guests': both, 'together': together.get('text') or together.get('id'),
                                                'apart': apart.get('text') or apart.get('id')})
    if clash:
        drop = {id(r) for pair in clash for r in pair}
        out['rules'] = [r for r in out['rules'] if id(r) not in drop]


def _clause(clause, ctx, out):
    canon = canonical(clause, ctx.keep)
    words = canon.split()
    devanagari = bool(DEVANAGARI.search(clause))
    mentions, problems = find_guests(words, ctx, devanagari)
    record = {'text': clause, 'canonical': canon}
    out['clauses'].append(record)
    for name, candidates in problems:
        options = ', '.join(f'{c["name"]} ({c["id"]})' for c in candidates) if candidates else 'nobody on the list'
        out['unresolved'].append(f'Clarify which “{name}”: {options}.' if candidates else f'“{name}” is not on the guest list.')
    if not devanagari:
        for raw, candidates in unknown_names(clause, words, mentions, ctx, {fold(p[0]) for p in problems}):
            hint = (' Did you mean ' + ' or '.join(c['name'] for c in candidates) + '?') if candidates else ''
            out['unresolved'].append(f'“{raw}” is not on the guest list.{hint}')
            problems.append((raw, candidates))
    if problems:
        record['intent'] = 'clarify'
        return  # Never apply an instruction with a guessed guest.
    subjects = [(s, ids, kind) for s, e, ids, kind in mentions]
    described = groups(canon, ctx)
    # Character positions for ordering: place word mentions by their index in the canonical string.
    positions = []
    offset = 0
    starts = []
    for w in words:
        offset = canon.find(w, offset)
        starts.append(offset)
        offset += len(w)
    for s, ids, kind in subjects:
        positions.append((starts[s], ids, kind))
    positions += [(pos, ids, kind) for pos, ids, kind in described]
    positions.sort(key=lambda p: p[0])
    if not positions and ctx.last_guests and re.match(r'(?:should|must|preferably|ideally|away from|far from|not near)\b', canon):
        positions = [(0, ctx.last_guests[k], 'guest') for k in range(len(ctx.last_guests))]
    elif not positions and re.search(PRONOUN, canon) and ctx.last_guests:
        positions = [(0, ctx.last_guests[k], 'guest') for k in range(len(ctx.last_guests))]
    elif re.search(PRONOUN, canon) and ctx.last_guests and len(positions) == 1:
        positions = [(0, ids, 'guest') for ids in ctx.last_guests] + positions
    mandatory = not (re.search(PREFERRED, canon) and not re.search(REQUIRED, canon))
    negated = bool(re.search(NEGATION, canon))
    sets = [ids for _, ids, _ in positions]
    role = next((kind.split(':', 1)[1] for _, _, kind in positions if kind.startswith('role:')), None)
    flat = list(dict.fromkeys(g for ids in sets for g in ids))
    rule = None

    def add(r):
        r.setdefault('mandatory', mandatory)
        r['text'] = clause[:300]
        out['rules'].append(r)
        record['intent'] = r['type']

    # Remove or replace earlier rules.
    if re.search(r'\b(remove|delete|drop|cancel|forget|undo|scrap|clear|hatao|remove)\b', canon) and re.search(r'\b(rule|rules|instruction|that|about|constraint)\b|\bremove\b', canon):
        targets = [r for r in ctx.rules if not flat or set(flat) & set(r.get('guests', []) + r.get('others', []))]
        if re.search(r'\b(together|apart|table|near|far)\b', canon):
            kinds = {'together': ('together',), 'apart': ('apart', 'separate'), 'table': ('fixed_table', 'head_table'),
                     'near': ('proximity',), 'far': ('proximity',)}
            wanted = {k for word, ks in kinds.items() if re.search(r'\b' + word + r'\b', canon) for k in ks}
            targets = [r for r in targets if r.get('type') in wanted]
        if targets:
            for r in targets:
                out['edits'].append({'op': 'remove', 'ruleId': r.get('id'), 'type': r.get('type')})
            record['intent'] = 'remove'
        else:
            out['unresolved'].append('No earlier rule matches that. Choose the rule to remove from the list.')
            record['intent'] = 'clarify'
        return
    replacing = bool(re.search(r'\b(instead|actually|rather|change|changed|switch|now)\b', canon))
    if re.match(r'what if\b', canon):
        out['whatIf'] = True  # a preview of consequences; nothing in it is offered for approval as an edit
        record['hypothetical'] = True

    # "The Sharma family just confirmed", "Riya is not coming": an RSVP change for review, never applied here.
    declined = re.search(r'\b(not coming|not come|can t come|cannot come|can not come|won t come|will not come|not attending|'
                         r'unable to come|unable to attend|can t make it|cannot make it|declined|regrets?|not a+ (?:pa|sak|rah)\w*|not a+[iy]\w*)\b', canon)
    accepted = re.search(r'\b(just )?(confirmed|accepted|rsvped yes|are coming|is coming|am coming|will come|will attend|attending|a+ rah[eiaā]\w*|a+[iy]e?ng[ea]|a+[iy]eg[aei])\b', canon)
    if flat and (declined or (accepted and not negated)) and not re.search(r'\b(seat|put|place|keep|move|table)\b', canon):
        for gid in flat:
            out.setdefault('guestUpdates', []).append({'guestId': gid, 'rsvp': 'declined' if declined else 'confirmed'})
        ctx.last_guests = [flat]
        record['intent'] = 'rsvp'
        return

    # "do not need to sit together" relaxes a together rule; it never asks for separation.
    if len(flat) >= 2 and re.search(r'\b(do not|don t|dont|not|no|needn t|need not) (?:need|have|necessarily|required)\b|\bneedn t\b|\bneed not\b', canon) \
            and re.search(r'\b(together|same table|with each other)\b', canon):
        targets = [r for r in ctx.rules if r.get('type') == 'together' and len(set(r.get('guests', [])) & set(flat)) >= 2]
        for r in targets:
            out['edits'].append({'op': 'remove', 'ruleId': r.get('id'), 'type': 'together'})
        if not targets:
            out.setdefault('notes', []).append('No rule keeps them together, so nothing changes. They may still share a table.')
        ctx.last_guests = sets
        record['intent'] = 'relax'
        return

    # Guest needs.
    found = []
    if re.search(r'\b(wheelchair|wheel chair)\b', canon) and re.search(r'\b(needs?|uses?|requires?|in a|has|have)\b', canon) and len(sets) == 1 and not described:
        found.append('wheelchair')
    if re.search(r'\b(warmth|warm|cold|heater)\b', canon) and re.search(r'\b(needs?|feels?|gets?|requires?|is|be)\b', canon) and len(sets) == 1 \
            and not re.search(r'\b(near|next to|close to|by)\b', canon) and not described:
        found.append('warmRequired')
    if found:
        for gid in flat:
            out['guestNeeds'].append({'guestId': gid, **{need: not negated for need in found}})
        ctx.last_guests = sets
        record['intent'] = 'need'
        return

    tables = table_refs(canon, ctx)
    if None in tables:
        out['unresolved'].append('That table is not in this room. Choose an existing table.')
        record['intent'] = 'clarify'
        return
    if re.search(r'\b(there|same table)\b', canon) and ctx.last_table and not tables:
        tables = [ctx.last_table]
    zone = next((z for z in ('front', 'back', 'left', 'right', 'centre', 'center', 'middle') if re.search(r'\b' + z + r'\b', canon)), None)
    head = bool(re.search(r'\b(head|main|top|high|sweetheart) table\b', canon))
    amenity = amenity_ref(canon, ctx) if re.search(r'\b(near|close to|next to|beside|by|far from|away from|far|not near|within|right by)\b', canon) else None

    if role and tables and not negated:
        add({'type': 'role', 'role': role, 'guests': [], 'tableIds': tables})
    elif amenity and flat:
        far = bool(re.search(r'\b(far|away from)\b', canon)) or (negated and re.search(r'\bnear\b', canon))
        r = {'type': 'proximity', 'guests': flat, 'amenityId': amenity, 'direction': 'far' if far else 'near'}
        amount = r'(\d+(?:\.\d+)?|' + '|'.join(NUMBERS) + r')'
        distance = re.search(r'\bwithin ' + amount + r'\s*(?:m|metres?|meters?)\b', canon) or \
            re.search(r'\b' + amount + r'\s*(?:m|metres?|meters?) (?:within|or less|or closer)\b', canon) or \
            re.search(r'\b(?:at least|more than) ' + amount + r'\s*(?:m|metres?|meters?)\b', canon)
        if distance:
            value = distance.group(1)
            r['distanceMetres'] = float(value) if value[0].isdigit() else float(NUMBERS[value])
        elif mandatory:
            out['unresolved'].append(('How far away? ' if r['direction'] == 'far' else 'How close is near? ')
                                     + 'Give a distance in metres, or say “if possible” to let me choose.')
            record['intent'] = 'clarify'
            return
        add(r)
    elif re.search(r'\b(spread|distribute|split|across|among|evenly|mix|mixed)\b', canon) and flat and (tables or re.search(r'\b(all|every) tables?\b', canon)):
        add({'type': 'distribution', 'guests': flat, 'tableIds': tables or [t['id'] for t in ctx.tables]})
    elif re.search(r'\b(before|after|ahead of|behind|closer to the (?:stage|front|head table) than|in that order|in order|order of)\b', canon) and len(flat) >= 2:
        if re.search(r'\b(after|behind)\b', canon) and len(sets) == 2:
            sets = sets[::-1]
        add({'type': 'precedence', 'guests': list(dict.fromkeys(g for ids in sets for g in ids))})
    elif head and flat and not negated:
        add({'type': 'head_table', 'guests': flat})
    elif tables and not flat and replacing and out['rules'] and out['rules'][-1]['type'] == 'fixed_table':
        # "Put Neha at table eight. Actually make that Table 12." One placement, the corrected one.
        out['rules'][-1]['tableId'] = tables[0]
        out['rules'][-1]['text'] = (out['rules'][-1]['text'] + ' → ' + clause)[:300]
        ctx.last_table = tables[0]
        record['intent'] = 'correction'
    elif tables and flat:
        if negated:
            out['unresolved'].append('I can’t yet keep guests off one table. Say which tables they may use instead.')
            record['intent'] = 'clarify'
            return
        if len(tables) > 1:
            out['unresolved'].append('Choose one table for these guests, or say “spread them across” those tables.')
            record['intent'] = 'clarify'
            return
        add({'type': 'fixed_table', 'guests': flat, 'tableId': tables[0]})
        ctx.last_table = tables[0]
    elif zone and flat:
        ids = zone_tables('centre' if zone in ('center', 'middle') else zone, ctx)
        if not ids:
            out['unresolved'].append(f'Place the tables in the room first, so I know which are at the {zone}.')
            record['intent'] = 'clarify'
            return
        add({'type': 'distribution', 'guests': flat, 'tableIds': ids, 'zone': zone})
    elif len(sets) >= 2 and (negated or re.search(r'\b(apart|separate|separately|away from|different tables?|not together)\b', canon)):
        if len(sets) == 2 and all(len(s) == 1 for s in sets):
            add({'type': 'apart', 'guests': [sets[0][0], sets[1][0]]})
        else:
            first, rest = sets[0], [g for ids in sets[1:] for g in ids if g not in sets[0]]
            if not first or not rest:
                out['unresolved'].append('Name two different groups to keep apart.')
                record['intent'] = 'clarify'
                return
            add({'type': 'separate', 'guests': list(first), 'others': list(dict.fromkeys(rest))})
    elif len(flat) >= 2 and re.search(r'\b(together|with|next to|beside|same table|alongside|near each other|close to each other)\b', canon):
        add({'type': 'together', 'guests': flat})
    elif len(sets) == 1 and len(flat) >= 2 and re.search(r'\b(together|same table)\b', canon) and not negated:
        add({'type': 'together', 'guests': flat})
    elif len(sets) == 1 and len(flat) >= 2 and re.search(r'\b(apart|separate|separately)\b', canon):
        out['unresolved'].append('Keep which two guests apart? Name both, or name the second group.')
        record['intent'] = 'clarify'
        return
    if out['rules'] and out['rules'][-1]['text'] == clause[:300]:
        if replacing:
            new = out['rules'][-1]
            for r in ctx.rules:
                if r.get('type') == new['type'] and set(r.get('guests', [])) & set(new.get('guests', [])):
                    out['edits'].append({'op': 'remove', 'ruleId': r.get('id'), 'type': r.get('type'), 'replacedBy': len(out['rules']) - 1})
        ctx.last_guests = sets


def validate_rule(item, guest_ids, table_ids, amenity_ids=()):
    """One proposed rule, from this parser or a model, checked against the plan. Returns (rule, None) or (None, reason)."""
    if not isinstance(item, dict) or item.get('type') not in RULE_TYPES:
        return None, 'A proposed rule has an unsupported type.'
    kind = item['type']
    ids = item.get('guests', [])
    if not isinstance(ids, list) or len(set(ids)) != len(ids) or any(not isinstance(x, str) or x not in guest_ids for x in ids):
        return None, 'A proposed rule contains unknown or invalid guests.'
    rule = {'type': kind, 'guests': ids, 'mandatory': item.get('mandatory', True) is not False}
    if kind == 'role':
        if not isinstance(item.get('role'), str) or not item['role'].strip():
            return None, 'A role rule needs a role.'
        rule['role'] = item['role'].strip()[:80]
    elif not ids:
        return None, 'A proposed rule names no guests.'
    if (kind == 'apart' and len(ids) != 2) or (kind in ('together', 'precedence') and len(ids) < 2):
        return None, 'A proposed rule has the wrong number of guests.'
    if kind == 'separate':
        others = item.get('others')
        if not isinstance(others, list) or not others or set(others) & set(ids) or any(x not in guest_ids for x in others):
            return None, 'A separate rule needs a second, different group.'
        rule['others'] = others
    if kind == 'fixed_table' or (kind == 'head_table' and item.get('tableId')):
        if item.get('tableId') not in table_ids:
            return None, 'A proposed rule names a table that is not in this room.'
        rule['tableId'] = item['tableId']
    if kind in ('distribution', 'role'):
        tables = item.get('tableIds')
        if not isinstance(tables, list) or not tables or len(set(tables)) != len(tables) or any(t not in table_ids for t in tables):
            return None, 'A proposed rule names tables that are not in this room.'
        rule['tableIds'] = tables
    if kind == 'proximity':
        if item.get('amenityId') not in amenity_ids or item.get('direction') not in ('near', 'far'):
            return None, 'A proximity rule needs a venue object and near or far.'
        rule.update(amenityId=item['amenityId'], direction=item['direction'])
        distance = item.get('distanceMetres')
        if distance is None:
            if rule['mandatory']:
                return None, 'A required proximity rule needs a distance.'
        elif type(distance) not in (int, float) or not 0 <= distance <= 1000:
            return None, 'Check the distance.'
        else:
            rule['distanceMetres'] = float(distance)
    if isinstance(item.get('text'), str):
        rule['text'] = item['text'][:300]
    return rule, None


def interpret_locally(plan, fallback=None):
    """The /api/interpret review result without a model. Nothing leaves this process."""
    result = parse(plan['requirements'], plan.get('guests', []), plan.get('tables', []), plan.get('amenities', []),
                   plan.get('venue'), plan.get('rules', []))
    guest_ids = {g['id'] for g in plan.get('guests', [])}
    table_ids = {t['id'] for t in plan.get('tables', [])}
    amenity_ids = {a['id'] for a in plan.get('amenities', [])}
    rules = []
    for item in result['rules']:
        rule, problem = validate_rule(item, guest_ids, table_ids, amenity_ids)
        if problem:
            result['unresolved'].append(problem)
        else:
            rules.append(rule)
    result['rules'] = rules
    result.pop('clauses', None)
    if fallback:
        result['fallback'] = fallback
    return result
