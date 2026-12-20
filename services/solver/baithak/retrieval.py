"""Hybrid guest retrieval: keyword (BM25) and vector search, fused by reciprocal rank.

The embedding is local and deterministic: hashed sound-folded words, character trigrams and a small
wedding-seating concept vocabulary, projected to DIM dimensions. It needs no model download and sends
no guest data anywhere. It is lexical-semantic, not a learned language model: it links "help walking"
to wheelchair guests through the concept list, and "Rjaesh" to "Rajesh" through trigrams, but it
does not understand arbitrary paraphrase. Vectors are stored with the guest graph as int8.
"""
import base64
import hashlib
import math

import numpy as np

try:
    from .identity import fold, jaro_winkler, sound
except ImportError:
    from identity import fold, jaro_winkler, sound

DIM = 128
VERSION = 1

# Words that mean the same thing for seating. Each group is one concept feature.
CONCEPTS = {
    'mobility': 'wheelchair walker walking mobility accessible accessibility ramp step steps stairs disabled disability',
    'warmth': 'warm warmth heater heaters heating cold chilly shawl',
    'child': 'child children kid kids infant infants baby babies toddler highchair highchairs',
    'elder': 'elder elders elderly senior seniors grandparent grandparents dadi dada nani nana grandmother grandfather old',
    'bride': 'bride bride’s brides ladkiwale ladki',
    'groom': 'groom groom’s grooms ladkewale ladka',
    'friend': 'friend friends',
    'study': 'college school university classmate classmates batchmate batchmates hostel',
    'work': 'colleague colleagues office work coworker coworkers boss',
    'family': 'family relative relatives cousin cousins uncle aunt chacha chachi mama mami masi mausi bua fufa',
    'pending': 'pending awaiting unconfirmed undecided maybe',
    'confirmed': 'confirmed attending coming accepted yes',
    'declined': 'declined regrets notcoming',
    'veg': 'veg vegetarian jain vegan',
}
CONCEPT_OF = {word: name for name, words in CONCEPTS.items() for word in words.split()}
STOP = set('a an the of in on at for to and or with who which what is are me my our show list find all any guests guest '
           'people please do does seat put place near how many much count total summary summarize summarise rsvp rsvps '
           'tell give check whose who s side sides needs need help helps someone anyone everyone our their'.split())


def stem(word):
    """Plural to singular, the same on both sides: cousins and cousin, friends and friend."""
    return word[:-1] if len(word) > 4 and word.endswith('s') and not word.endswith('ss') else word


def tokens(text):
    return [w for w in fold(text).split() if w not in STOP]


def node_text(node, graph):
    """Only the fields the graph already keeps for seating; never notes, phone numbers or meals."""
    family = graph['families'][node['family']]['name'] if node.get('family') is not None else ''
    parts = [node['name'], *node.get('aliases', ()), family, node.get('relation', ''), node.get('side', ''), node['rsvp']]
    return ' '.join(p for p in parts if p)


def _bucket(feature):
    digest = hashlib.blake2b(feature.encode(), digest_size=8).digest()
    value = int.from_bytes(digest, 'little')
    return value % DIM, 1.0 if (value >> 63) & 1 else -1.0


def embed(text, extra=()):
    vector = np.zeros(DIM, dtype=np.float32)
    features = []
    for word in tokens(text):
        key = sound(word)
        features.append(('w:' + key, 2.0))
        padded = f'^{key}$'
        features.extend(('c:' + padded[i:i + 3], 0.5) for i in range(len(padded) - 2))
        if word in CONCEPT_OF:
            features.append(('k:' + CONCEPT_OF[word], 3.0))
    features.extend(('k:' + concept, 3.0) for concept in extra)
    for feature, weight in features:
        index, sign = _bucket(feature)
        vector[index] += sign * weight
    norm = float(np.linalg.norm(vector))
    return vector / norm if norm else vector


def node_concepts(graph, i):
    concepts = []
    if i in set(graph['needs'].get('wheelchair', ())):
        concepts.append('mobility')
    if i in set(graph['needs'].get('warmRequired', ())):
        concepts.append('warmth')
    return concepts


class Index:
    def __init__(self, matrix, documents):
        self.matrix = matrix  # rows are unit vectors
        self.documents = documents  # token lists for BM25
        self.df = {}
        for doc in documents:
            for term in set(doc):
                self.df[term] = self.df.get(term, 0) + 1
        self.avg = sum(map(len, documents)) / max(1, len(documents))

    @classmethod
    def build(cls, graph):
        texts = [node_text(node, graph) for node in graph['guests']]
        matrix = np.stack([embed(t, node_concepts(graph, i)) for i, t in enumerate(texts)]) if texts else np.zeros((0, DIM), np.float32)
        return cls(matrix, [cls._terms(t, node_concepts(graph, i)) for i, t in enumerate(texts)])

    @staticmethod
    def _terms(text, concepts=()):
        words = [stem(sound(w)) for w in tokens(text)]
        return words + ['#' + c for c in concepts] + ['#' + CONCEPT_OF[w] for w in tokens(text) if w in CONCEPT_OF]

    def dump(self):
        """int8 storage: unit vectors times 127, base64. 5,000 guests take about 850 KB."""
        packed = np.clip(np.round(self.matrix * 127), -127, 127).astype(np.int8)
        return {'version': VERSION, 'dim': DIM, 'vectors': base64.b64encode(packed.tobytes()).decode()}

    @classmethod
    def load(cls, graph):
        stored = graph.get('index')
        if not stored or stored.get('version') != VERSION or stored.get('dim') != DIM:
            return cls.build(graph)  # graphs saved before the index existed
        packed = np.frombuffer(base64.b64decode(stored['vectors']), dtype=np.int8)
        n = len(graph['guests'])
        if packed.size != n * DIM:
            return cls.build(graph)
        matrix = packed.reshape(n, DIM).astype(np.float32)
        norms = np.linalg.norm(matrix, axis=1, keepdims=True)
        matrix = np.divide(matrix, norms, out=np.zeros_like(matrix), where=norms > 0)
        texts = [node_text(node, graph) for node in graph['guests']]
        return cls(matrix, [cls._terms(t, node_concepts(graph, i)) for i, t in enumerate(texts)])

    def vector_search(self, query, k):
        if not len(self.matrix):
            return []
        q = embed(query)
        if not q.any():
            return []
        scores = self.matrix @ q
        order = np.argsort(-scores, kind='stable')[:k]
        return [(int(i), float(scores[i])) for i in order if scores[i] > 0.25]

    def keyword_search(self, query, k, k1=1.2, b=0.75):
        terms = self._terms(query)
        if not terms:
            return []
        n = len(self.documents)
        scores = []
        for i, doc in enumerate(self.documents):
            score = 0.0
            for term in terms:
                tf = doc.count(term)
                if tf:
                    idf = math.log(1 + (n - self.df[term] + 0.5) / (self.df[term] + 0.5))
                    score += idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * len(doc) / self.avg))
            if score > 0:
                scores.append((i, score))
        scores.sort(key=lambda s: (-s[1], s[0]))
        return scores[:k]

    def search(self, query, k=20, rrf=60):
        """Reciprocal rank fusion of the two lists. Each hit says which retrievers found it."""
        fused = {}
        for name, hits in (('keyword', self.keyword_search(query, k * 3)), ('vector', self.vector_search(query, k * 3))):
            for rank, (i, score) in enumerate(hits):
                entry = fused.setdefault(i, {'index': i, 'score': 0.0, 'by': {}})
                entry['score'] += 1 / (rrf + rank + 1)
                entry['by'][name] = round(score, 4)
        ranked = sorted(fused.values(), key=lambda e: (-e['score'], e['index']))
        return ranked[:k]


def attach(graph):
    """Store the vector index inside the graph document."""
    graph['index'] = Index.build(graph).dump()
    return graph


def search(graph, query, k=20):
    return Index.load(graph).search(query, k)


def relevant(graph, query):
    """Every guest a free-text question is about, best first. The count is never capped here.

    Each word must hold for a guest: literally where any guest has the word, else through its concept
    ("walking" to wheelchair guests). Only when no word matches anything does vector similarity decide,
    which catches misspellings such as "collge freinds". An unmatched word otherwise means no answer:
    "the Mehta cousins" with no Mehta returns nobody, not every cousin.
    """
    return lookup(graph, query)['guests']


def lookup(graph, query):
    """relevant() with the spelling corrections it made, so a reply can say what it read."""
    index = Index.load(graph)
    words = tokens(query)
    if not words:
        return {'guests': [], 'corrected': {}}
    vocabulary = {}
    for node in graph['guests']:
        for w in tokens(node_text(node, graph)):
            vocabulary.setdefault(stem(sound(w)), w)
    allowed, unmatched, corrected = None, [], {}
    for word in words:
        term = stem(sound(word))
        if term not in vocabulary and len(term) >= 4 and word not in CONCEPT_OF:
            # Misspelt? Take the closest word on the list, if it is very close.
            best = max(vocabulary, key=lambda t: (jaro_winkler(term, t), t), default=None)
            if best and jaro_winkler(term, best) >= 0.9:
                corrected[word] = vocabulary[best]
                term = best
        hits = {i for i, doc in enumerate(index.documents) if term in doc}
        if not hits and word in CONCEPT_OF:
            hits = {i for i, doc in enumerate(index.documents) if '#' + CONCEPT_OF[word] in doc}
        if not hits:
            unmatched.append(word)
            continue
        allowed = hits if allowed is None else allowed & hits
    n = len(index.documents)
    if allowed is None:
        return {'guests': [i for i, score in index.vector_search(query, n) if score >= 0.45], 'corrected': corrected}
    if unmatched or not allowed:
        return {'guests': [], 'corrected': corrected}
    order = {h['index']: rank for rank, h in enumerate(index.search(query, n))}
    return {'guests': sorted(allowed, key=lambda i: (order.get(i, n), i)), 'corrected': corrected}


def explain(text):
    """For tests and debugging: what the query becomes."""
    return {'tokens': tokens(text), 'concepts': sorted({CONCEPT_OF[w] for w in tokens(text) if w in CONCEPT_OF})}


__all__ = ['DIM', 'Index', 'attach', 'embed', 'search', 'relevant', 'explain']
