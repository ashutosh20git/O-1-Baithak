"""Who does a phrase refer to? Exact names first, then aliases, partial names and fuzzy matches.

Works across scripts: Devanagari is transliterated to Latin before comparing, so "राज घोष" and
"Raj Ghosh" meet. A fuzzy match is only ever a suggestion; the caller must ask before acting.
The same rules live in apps/web/components/identity.mjs; keep the two in step.
"""
import re
import unicodedata

# Devanagari to Latin, phonetic and lossy: good enough to compare names, never shown to people.
VOWELS = {'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ii', 'उ': 'u', 'ऊ': 'uu', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au',
          'ऑ': 'o', 'ऍ': 'e'}
SIGNS = {'ा': 'aa', 'ि': 'i', 'ी': 'ii', 'ु': 'u', 'ू': 'uu', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e'}
CONSONANTS = dict(zip('कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसहळ',
                      ['k', 'kh', 'g', 'gh', 'n', 'ch', 'chh', 'j', 'jh', 'n', 't', 'th', 'd', 'dh', 'n', 't', 'th', 'd', 'dh', 'n',
                       'p', 'ph', 'b', 'bh', 'm', 'y', 'r', 'l', 'v', 'sh', 'sh', 's', 'h', 'l']))
NUKTA = {'क़': 'q', 'ख़': 'kh', 'ग़': 'g', 'ज़': 'z', 'ड़': 'd', 'ढ़': 'dh', 'फ़': 'f', 'य़': 'y'}
VIRAMA, ANUSVARA, CHANDRABINDU, VISARGA, NUKTA_SIGN = '्', 'ं', 'ँ', 'ः', '़'


def transliterate(text):
    return re.sub('[\u0900-\u097f]+', lambda m: _word(m.group()), unicodedata.normalize('NFC', str(text)))


def _word(word):
    """One Devanagari word as syllables [consonants, vowel, inherent], then Hindi schwa deletion."""
    syllables, i = [], 0
    while i < len(word):
        ch, nxt = word[i], word[i + 1] if i + 1 < len(word) else ''
        if ch in CONSONANTS:
            latin = NUKTA.get(ch + nxt, CONSONANTS[ch]) if nxt == NUKTA_SIGN else CONSONANTS[ch]
            i += nxt == NUKTA_SIGN
            if syllables and syllables[-1][1] == '' and not syllables[-1][2]:
                syllables[-1][0] += latin  # after a virama: a consonant cluster
                syllables[-1][1], syllables[-1][2] = 'a', True
                syllables[-1][4] += 1
            else:
                syllables.append([latin, 'a', True, '', 1])
        elif ch in SIGNS and syllables:
            syllables[-1][1], syllables[-1][2] = SIGNS[ch], False
        elif ch == VIRAMA and syllables:
            syllables[-1][1], syllables[-1][2] = '', False
        elif ch in (ANUSVARA, CHANDRABINDU) and syllables:
            syllables[-1][3] += 'n'
            syllables[-1][2] = False
        elif ch == VISARGA and syllables:
            syllables[-1][3] += 'h'
        elif ch in VOWELS:
            syllables.append(['', VOWELS[ch], False, '', 0])
        i += 1
    # Schwa deletion: the inherent vowel goes at the end of a word, and between a vowel and a consonant-vowel.
    # Right to left, so a deletion is seen by the syllable before it and two in a row never go.
    last = len(syllables) - 1
    for n in range(last, -1, -1):
        item = syllables[n]
        if not item[2] or not item[0] or item[3]:
            continue
        if n == last and n > 0:
            item[1] = ''
        elif 0 < n < last and syllables[n - 1][1] and syllables[n + 1][4] == 1 and syllables[n + 1][1]:
            # Not before a consonant cluster: कुलकर्णी is kul-kar-ni.
            item[1] = ''
    return ''.join(c + v + x for c, v, _, x, _ in syllables)


def fold(text):
    """Lowercase Latin letters without accents or punctuation, from any supported script."""
    text = transliterate(str(text or ''))
    text = unicodedata.normalize('NFKD', text).casefold()
    text = ''.join(c for c in text if not unicodedata.combining(c))
    return ' '.join(re.sub(r"[^\w\s]|_", ' ', text).split())


def sound(token):
    """Spellings that sound alike, such as Riya and Riyaa, or Shreya and Sreya, compare equal."""
    for a, b in (('aa', 'a'), ('ee', 'i'), ('ii', 'i'), ('oo', 'u'), ('uu', 'u'), ('sh', 's'), ('ph', 'f'),
                 ('th', 't'), ('dh', 'd'), ('bh', 'b'), ('kh', 'k'), ('gh', 'g'), ('chh', 'c'), ('ch', 'c'),
                 ('w', 'v'), ('z', 'j'), ('q', 'k'), ('y', 'i')):
        token = token.replace(a, b)
    return re.sub(r'([a-z])\1+', r'\1', token)


def jaro_winkler(a, b):
    if a == b:
        return 1.0
    if not a or not b:
        return 0.0
    window = max(len(a), len(b)) // 2 - 1
    hits_a, hits_b = [False] * len(a), [False] * len(b)
    matches = 0
    for i, ch in enumerate(a):
        for j in range(max(0, i - window), min(len(b), i + window + 1)):
            if not hits_b[j] and b[j] == ch:
                hits_a[i] = hits_b[j] = True
                matches += 1
                break
    if not matches:
        return 0.0
    k = transpositions = 0
    for i, ch in enumerate(a):
        if hits_a[i]:
            while not hits_b[k]:
                k += 1
            transpositions += ch != b[k]
            k += 1
    jaro = (matches / len(a) + matches / len(b) + (matches - transpositions / 2) / matches) / 3
    prefix = 0
    for x, y in zip(a[:4], b[:4]):
        if x != y:
            break
        prefix += 1
    return jaro + prefix * 0.1 * (1 - jaro)


def labels(guest):
    """Every way a guest may be named: full name, first name and recorded aliases."""
    names = [guest.get('name', '')] + [a for a in guest.get('aliases') or [] if isinstance(a, str)]
    return [fold(n).split() for n in names if fold(n)]


def score(query, guest):
    """1.0 is an exact name or alias; partial names ("Raj D") score just under; fuzzy below that."""
    words = fold(query).split()
    if not words:
        return 0.0, 'none'
    best, kind = 0.0, 'none'
    for parts in labels(guest):
        if words == parts:
            return 1.0, 'exact'
        # Every query word is a name word or the start of one, in order: a partial name.
        position, matched = 0, True
        for word in words:
            while position < len(parts) and not parts[position].startswith(word):
                position += 1
            if position == len(parts):
                matched = False
                break
            position += 1
        if matched and (len(words) > 1 or words[0] == parts[0]):
            full = sum(w in parts for w in words) == len(words)
            value = 0.97 if full else 0.95
            if value > best:
                best, kind = value, 'partial'
            continue
        # Fuzzy: pair each query word with its closest name word by sound.
        if len(words) <= len(parts) + 1:
            total = sum(max(jaro_winkler(sound(w), sound(p)) for p in parts) for w in words) / len(words)
            coverage = min(len(words), len(parts)) / max(len(words), len(parts))
            value = total * (0.85 + 0.15 * coverage)
            if value > best and value >= 0.80:
                best, kind = value, 'fuzzy'
    return best, kind


def resolve(query, guests, limit=5, threshold=0.86):
    """exact: one guest. ambiguous: several equally good. suggest: fuzzy only, ask first. none."""
    scored = []
    for index, guest in enumerate(guests):
        value, kind = score(query, guest)
        if kind != 'none' and (kind != 'fuzzy' or value >= threshold):
            scored.append((value, kind, index))
    scored.sort(key=lambda s: (-s[0], s[2]))
    candidates = [{'index': i, 'name': guests[i].get('name'), 'score': round(v, 3), 'kind': k} for v, k, i in scored[:limit]]
    if not candidates:
        return {'status': 'none', 'candidates': []}
    top = [c for c in candidates if c['score'] == candidates[0]['score']]
    if candidates[0]['kind'] == 'fuzzy':
        return {'status': 'suggest', 'candidates': candidates}
    if len(top) > 1 or (candidates[0]['kind'] == 'partial' and len([c for c in candidates if c['kind'] != 'fuzzy']) > 1):
        return {'status': 'ambiguous', 'candidates': [c for c in candidates if c['kind'] != 'fuzzy']}
    return {'status': 'exact', 'candidates': candidates[:1]}
