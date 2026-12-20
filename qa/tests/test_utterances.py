"""Typed instructions from qa/fixtures/utterances.json (all must pass) and the held-out set (measured)."""
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services' / 'solver'))
from baithak.commands import RULE_TYPES, parse, zone_tables, Context  # noqa: E402
from baithak.ingestion import extract  # noqa: E402

FIXTURES = ROOT / 'qa' / 'fixtures'
MAIN = json.loads((FIXTURES / 'utterances.json').read_text())
HELD = json.loads((FIXTURES / 'utterances-heldout.json').read_text())
HELD_OUT_TARGET = 0.80  # fixed before the first held-out run; the measured rate goes to the report


@pytest.fixture(scope='module')
def world():
    guests = extract((FIXTURES / 'documents' / 'guest-list.csv').read_bytes(), 'guest-list.csv')['guests']
    for g in guests:
        g['id'] = g['externalId']
        g['role'] = MAIN['roles'].get(g['id'], '')
    tables = [{'id': f't{i}', 'name': f'Table {i}', 'xMetres': 4 + ((i - 1) % 8) * 4, 'yMetres': 4 + ((i - 1) // 8) * 5,
               **({'headTable': True} if i == 1 else {})} for i in range(1, 41)]
    return guests, tables, MAIN['amenities'], MAIN['venue'], MAIN['rules']


def group(token, world):
    guests, tables, amenities, venue, _ = world
    if not isinstance(token, str):
        return token
    name, _, arg = token[1:].partition(':')
    if name == 'all':
        return [t['id'] for t in tables]
    if name == 'zone':
        return zone_tables(arg, Context(guests, tables, amenities, venue, []))
    if name == 'surname':
        return [g['id'] for g in guests if g['name'].split()[-1] == arg]
    if name == 'family-of':
        family = next(g['family'] for g in guests if g['id'] == arg)
        return [g['id'] for g in guests if g['family'] == family]
    test = {'elder': lambda g: 'grandparent' in g.get('relation', '').lower(),
            'child': lambda g: g.get('type') in ('child', 'infant'),
            'bride': lambda g: g.get('side') == 'bride', 'groom': lambda g: g.get('side') == 'groom',
            'wheelchair': lambda g: g.get('wheelchair')}[name]
    return [g['id'] for g in guests if test(g)]


def outcome(item, world):
    """None when the parse matches what the item expects, else what differed."""
    guests, tables, amenities, venue, rules = world
    got = parse(item['text'], guests, tables, amenities, venue, rules)
    expect = item['expect']
    if not expect.get('unresolved') and got['unresolved']:
        return f'unexpected unresolved {got["unresolved"]}'
    for phrase in expect.get('unresolved', []):
        if not any(phrase in u for u in got['unresolved']):
            return f'missing unresolved “{phrase}” in {got["unresolved"]}'
    if expect.get('unresolved') and got['rules']:
        return f'a rule was made despite a clarification: {got["rules"]}'
    if len(got['rules']) != len(expect.get('rules', [])):
        return f'{len(got["rules"])} rules, expected {len(expect.get("rules", []))}: {got["rules"]}'
    for want, have in zip(expect.get('rules', []), got['rules']):
        for key, value in want.items():
            value = group(value, world) if key in ('guests', 'others', 'tableIds') else value
            mine = have.get(key, True if key == 'mandatory' else None)
            if key in ('guests', 'others') and want['type'] != 'precedence':
                value, mine = sorted(value), sorted(mine or [])
            if key == 'tableIds':
                value, mine = sorted(value), sorted(mine or [])
            if mine != value:
                return f'{key}: got {mine!r}, expected {value!r}'
    if [{k: v for k, v in n.items()} for n in got['guestNeeds']] != expect.get('needs', []):
        return f'needs {got["guestNeeds"]}'
    if [{'op': e['op'], 'ruleId': e['ruleId']} for e in got['edits']] != expect.get('edits', []):
        return f'edits {got["edits"]}'
    return None


@pytest.mark.parametrize('item', MAIN['utterances'], ids=[u['id'] for u in MAIN['utterances']])
def test_utterance(item, world):
    assert outcome(item, world) is None, outcome(item, world)


def test_every_rule_type_is_reachable_from_text():
    types = {r['type'] for u in MAIN['utterances'] for r in u['expect'].get('rules', [])}
    assert types == set(RULE_TYPES)


def test_held_out_accuracy(world):
    results = {u['id']: outcome(u, world) for u in HELD['utterances']}
    failed = {k: v for k, v in results.items() if v}
    rate = 1 - len(failed) / len(results)
    out = ROOT / 'qa' / 'results'
    out.mkdir(exist_ok=True)
    (out / 'heldout-utterances.json').write_text(json.dumps(
        {'total': len(results), 'passed': len(results) - len(failed), 'rate': round(rate, 3), 'failed': failed},
        ensure_ascii=False, indent=1))
    assert rate >= HELD_OUT_TARGET, failed
