"""Guest identity and retrieval on the synthetic 400-guest roster, built through the product import path.

Expected counts come from the imported rows themselves, never from fixtures/expected-roster.json.
"""
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services' / 'solver'))
from baithak import retrieval  # noqa: E402
from baithak.guest_graph import MAX_SOURCES, answer, build_graph, retrieve  # noqa: E402
from baithak.identity import resolve, transliterate  # noqa: E402
from baithak.ingestion import extract  # noqa: E402

DOCS = ROOT / 'qa' / 'fixtures' / 'documents'


@pytest.fixture(scope='module')
def guests():
    return extract((DOCS / 'guest-list.csv').read_bytes(), 'guest-list.csv')['guests']


@pytest.fixture(scope='module')
def graph(guests):
    return json.loads(json.dumps(build_graph(guests)))  # as stored and reloaded


def ref(guests, external):
    return '@' + str(next(i for i, g in enumerate(guests) if g['externalId'] == external) + 1)


def test_two_rajs_are_never_confused(graph, guests):
    deshpande, ghosh = ref(guests, 'G006'), ref(guests, 'G341')
    a = answer(graph, 'Is Raj Deshpande coming?', [])
    assert a['message'].startswith(f'Raj Deshpande ({deshpande})') and a['graphMatches'] == [int(deshpande[1:]) - 1]
    b = answer(graph, 'Is Raj Ghosh confirmed?', [])
    assert b['message'].startswith(f'Raj Ghosh ({ghosh})')
    both = answer(graph, 'Where is Raj?', [])
    assert 'Which guest did you mean' in both['message'] and deshpande in both['message'] and ghosh in both['message']
    assert [c['name'] for c in resolve('Raj D', guests)['candidates']] == ['Raj Deshpande']
    assert resolve('Raj', guests)['status'] == 'ambiguous'


def test_a_close_spelling_is_suggested_and_never_acted_on(graph, guests):
    ghosh = ref(guests, 'G341')
    a = answer(graph, 'Is Raj Gosh coming?', [])
    assert a['graphMatches'] == [] and a['suggestions'][0]['ref'] == ghosh and 'Did you mean Raj Ghosh' in a['message']
    with pytest.raises(ValueError, match='Did you mean Raj Ghosh'):
        retrieve(graph, 'Seat Raj Gosh near the stage', [])


def test_devanagari_names_meet_their_latin_spelling(graph, guests):
    assert transliterate('राज घोष') == 'raaj ghosh'
    assert transliterate('नेहा कुलकर्णी') == 'nehaa kulkarnii'
    a = answer(graph, 'Is राज घोष confirmed?', [])
    assert a['message'].startswith(f'Raj Ghosh ({ref(guests, "G341")})')
    assert [g['ref'] for g in retrieve(graph, 'नेहा कुलकर्णी को स्टेज के पास बिठाओ', [])] == [ref(guests, 'G005')]


def test_citations_stop_at_eight_but_counts_do_not(graph, guests):
    a = answer(graph, 'Summarize my guest list', [])
    assert '400 guests' in a['message'] and len(a['sources']) == MAX_SOURCES and len(a['graphMatches']) == 400
    friends = [g for g in guests if 'family friend' in g.get('relation', '').lower()]
    b = answer(graph, 'List the family friends', [])
    assert b['message'].startswith(f'{len(friends)} guests match') and len(b['sources']) == MAX_SOURCES
    assert len(b['graphMatches']) == len(friends) > MAX_SOURCES
    assert f'and {len(friends) - MAX_SOURCES} more' in b['message']


def test_hybrid_search_answers_free_text_questions(graph, guests):
    def matches(q):
        return sorted(answer(graph, q, [])['graphMatches'])
    wheelchair = sorted(i for i, g in enumerate(guests) if g.get('wheelchair'))
    assert len(wheelchair) == 6 and matches('Who needs help walking?') == wheelchair
    groom_cousins = sorted(i for i, g in enumerate(guests) if g.get('relation') == "Groom's cousin")
    assert groom_cousins and matches('Who are the groom side cousins?') == groom_cousins
    mehta = sorted(i for i, g in enumerate(guests) if g['name'].endswith(' Mehta') and 'cousin' in g.get('relation', ''))
    assert mehta and matches('Who are the Mehta cousins?') == mehta
    classmates = sorted(i for i, g in enumerate(guests) if 'classmate' in g.get('relation', '').lower())
    assert matches('list the classmates') == classmates == matches('list the clasmates')
    assert matches('Who are the college classmates?') == classmates  # college: a concept for classmates
    assert answer(graph, 'Who are the Zzyx cousins?', [])['message'] == 'No guests match those details in the uploaded list.'
    assert answer(graph, 'Show me the map', []) is None


def test_a_misspelt_word_is_corrected_and_said(graph):
    a = answer(graph, 'Who are the neighbuors?', [])
    assert a['corrected'] == {'neighbuors': 'neighbour'} and a['message'].startswith('Reading “neighbuors” as “neighbour”')


def test_vector_index_is_stored_compact_and_reloads_the_same(graph):
    stored = graph['index']
    assert stored['dim'] == retrieval.DIM and len(stored['vectors']) < 70_000  # int8, base64
    fresh = retrieval.Index.build(graph)
    loaded = retrieval.Index.load(graph)
    for q in ('groom cousins', 'help walking', 'Mehta', 'Raj Gosh'):
        # int8 storage moves scores by quantisation error only; near-ties may swap places.
        before = dict(fresh.vector_search(q, 400))
        after = dict(loaded.vector_search(q, 400))
        common = before.keys() & after.keys()
        assert len(common) >= 0.95 * max(len(before), len(after))
        assert max(abs(before[i] - after[i]) for i in common) < 0.03
        assert retrieval.relevant(graph, q) == retrieval.lookup(json.loads(json.dumps(graph)), q)['guests']
    assert (retrieval.embed('Raj Ghosh') == retrieval.embed('Raj Ghosh')).all()


def test_index_never_holds_private_fields(guests):
    a = build_graph([dict(g, notes='PRIVATE NOTE', phone='+91 98') for g in guests[:20]])
    b = build_graph([dict(g, notes='other', phone='') for g in guests[:20]])
    assert a['index'] == b['index'] and 'PRIVATE' not in json.dumps(a) and '+91' not in json.dumps(a)


def test_nicknames_from_the_list_resolve():
    data = b'Guest Name,Nickname,Family,RSVP\nNeha Kulkarni,Nehu; Neh,Kulkarni,Confirmed\nRaj Ghosh,,Ghosh,Pending\n'
    rows = extract(data, 'nicknames.csv')['guests']
    assert rows[0]['aliases'] == ['Nehu', 'Neh']
    graph = build_graph(rows)
    assert answer(graph, 'Is Nehu coming?', [])['message'].startswith('Neha Kulkarni (@1) is confirmed')
    many = ';'.join(f'n{i}' for i in range(11)).encode()
    bad = extract(b'Guest Name,Nickname\nAsha Rao,' + many + b'\n', 'bad.csv')
    assert bad['guests'] == [] and 'nicknames' in bad['unresolved'][0]['reason']


COMMANDS_WITHOUT_NAMES = '''Add five round tables of ten
Make the head table rectangular
Keep families together
Put the heaters near the elderly
Seat children away from the speakers
Move the stage to the north wall
Use 40 tables with 10 chairs each
No heaters this time
Seat vegetarians together
Place the bar far from the kids
Put wheelchair users near the entrance
Swap tables 3 and 4
Remove the dance floor
Rename table 1 to Mehndi
Lock table 8
Keep the bride side and groom side mixed
Only confirmed guests please
Make the room 30 by 20 metres
Put the DJ near the dance floor
Leave two empty chairs at every table
Make sure no one sits alone
Balance the tables by age
Set up 12 tables for the sangeet
Sure, put them together'''.split('\n')


@pytest.mark.parametrize('command', COMMANDS_WITHOUT_NAMES)
def test_commands_without_names_never_get_a_name_suggestion(graph, command):
    assert retrieve(graph, command, []) == []
