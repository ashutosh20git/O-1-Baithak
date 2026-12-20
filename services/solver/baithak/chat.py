"""Resolve cheap turns and prepare a bounded, server-selected model context."""
import gzip
import json
import boto3
import os
import re
import threading
import time

if __package__:
    from . import basic_edits, conversation, guest_graph, scope
    from .limits import MAX_GUESTS, MAX_TABLES
    from .storage import Storage
else:  # standalone interpretation Lambda
    import basic_edits, conversation, guest_graph, scope
    from limits import MAX_GUESTS, MAX_TABLES
    from storage import Storage


REQUESTS_PER_MINUTE = 12
LIMIT_MESSAGE = 'Too many requests for advanced seating help. Try again in a minute.'
_lock = threading.Lock()
_minute = _calls = 0


def local_budget():
    """The loopback development server has no accounts. Share one allowance."""
    global _minute, _calls
    with _lock:
        minute = int(time.time()) // 60
        if _minute != minute:
            _minute, _calls = minute, 0
        _calls += 1
        return _calls <= REQUESTS_PER_MINUTE


def _rows(rows, limit, fields):
    if not isinstance(rows, list) or len(rows) > limit:
        raise ValueError('Invalid seating request.')
    cleaned = []
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError('Invalid seating data.')
        item = {k: row.get(k, '') for k in fields}
        if any(not isinstance(v, str) or len(v) > 200 for v in item.values()):
            raise ValueError('Use names and identifiers up to 200 characters.')
        cleaned.append(item)
    return cleaned


def _details(plan, data):
    """Optional seating fields the local parser can use: groups, roles, table positions, venue objects, rules.
    Only these keys, with checked types; anything else in the request is dropped."""
    texts = {'side': ('bride', 'groom', 'both', ''), 'relation': None, 'type': ('adult', 'child', 'infant', ''), 'role': None}
    for row, raw in zip(plan['guests'], data.get('guests', [])):
        for key, allowed in texts.items():
            value = raw.get(key)
            if isinstance(value, str) and len(value) <= 200 and (allowed is None or value in allowed) and value:
                row[key] = value
        for key in ('wheelchair', 'warmRequired'):
            if raw.get(key) is True:
                row[key] = True
    for row, raw in zip(plan['tables'], data.get('tables', [])):
        for key in ('xMetres', 'yMetres'):
            if type(raw.get(key)) in (int, float) and 0 <= raw[key] <= 1000:
                row[key] = raw[key]
        if raw.get('headTable') is True:
            row['headTable'] = True
    plan['amenities'] = []
    for raw in data.get('amenities', [])[:200] if isinstance(data.get('amenities'), list) else []:
        if isinstance(raw, dict) and isinstance(raw.get('id'), str) and len(raw['id']) <= 200:
            item = {'id': raw['id'], **{k: raw[k] for k in ('name', 'type') if isinstance(raw.get(k), str) and len(raw[k]) <= 200}}
            item.update({k: raw[k] for k in ('xMetres', 'yMetres') if type(raw.get(k)) in (int, float)})
            plan['amenities'].append(item)
    venue = data.get('venue') if isinstance(data.get('venue'), dict) else {}
    plan['venue'] = {k: venue[k] for k in ('widthMetres', 'heightMetres') if type(venue.get(k)) in (int, float) and 0 < venue[k] <= 1000}
    plan['rules'] = []
    for raw in data.get('rules', [])[:500] if isinstance(data.get('rules'), list) else []:
        if isinstance(raw, dict) and isinstance(raw.get('id'), str) and isinstance(raw.get('type'), str):
            plan['rules'].append({'id': raw['id'][:200], 'type': raw['type'][:40],
                                  **{k: [x for x in raw[k] if isinstance(x, str)][:MAX_GUESTS] for k in ('guests', 'others') if isinstance(raw.get(k), list)},
                                  **({'tableId': raw['tableId']} if isinstance(raw.get('tableId'), str) else {})})


def _context(context):
    if not isinstance(context, dict) or not isinstance(context.get('state'), dict):
        raise ValueError('Invalid conversation.')
    state = context['state']
    history = context.get('history', [])
    if not isinstance(history, list) or len(history) > 12:
        raise ValueError('Invalid conversation history.')
    if 'question' in state or any(v is None for v in state.values()):
        raise ValueError('Invalid conversation state.')
    conversation.changes(json.dumps(state))
    recent = []
    for turn in history:
        if (not isinstance(turn, dict) or turn.get('role') not in ('user', 'assistant')
                or not isinstance(turn.get('text'), str)):
            raise ValueError('Invalid conversation history.')
        text = turn['text']
        if len(text) <= 2000 and not scope.UNRELATED.search(scope.normalize(text)):
            recent.append({'role': turn['role'], 'text': text})
    return {'state': state, 'history': recent[-6:]}


def _answer(message, status='answer'):
    return {'status': status, 'message': message, 'sources': []}


def _refusal(chat):
    return (_answer(scope.REDIRECT, 'out_of_scope') if chat
            else {'status': 'out_of_scope', 'error': scope.REDIRECT})


def read_graph(owner, data):
    storage = Storage(os.environ.get('S3_BUCKET', 'baithak-documents-local'))
    key = data['graphKey']
    if isinstance(key, str) and key.startswith('shared:'):
        match = re.fullmatch('shared:([0-9a-f]{32}):[0-9a-f]{32}', key)
        table = os.getenv('SHARED_EVENTS')
        if not owner or not match or not table:
            raise ValueError('Invalid shared list reference.')
        pk = 'event#' + match[1]
        head = boto3.client('dynamodb').get_item(TableName=table,
            Key={'pk': {'S': pk}, 'sk': {'S': 'head'}}, ConsistentRead=True).get('Item', {})
        role = head.get('members', {}).get('M', {}).get(owner, {}).get('S')
        if (role not in ('owner', 'planner') or head.get('graph', {}).get('S') != key
                or head.get('archived', {}).get('BOOL')):
            raise ValueError('Shared guest list unavailable. Reopen the event.')
        # The pointer always comes from the authorized version, never the caller.
        payload = storage.read(head['file']['S'], 4_100_000)
        document = json.loads(gzip.decompress(payload))['chat']['document']
        if document['graphKey'] != key:
            raise ValueError('The shared guest list changed.')
        return guest_graph.build_graph(document['guests'])
    return storage.load_graph(owner, data['graphKey'])


def prepare(data, owner=None):
    """Return (plan, None) for inference or (None, immediate response)."""
    chat = 'conversation' in data
    text = data.get('requirements')
    limit = 2000 if chat else 10000
    if not isinstance(text, str) or not text.strip() or len(text) > limit:
        raise ValueError(f'Enter seating instructions up to {limit} characters.')
    query = scope.normalize(text)
    if scope.UNRELATED.search(query):
        return None, _refusal(chat)
    plan = {'requirements': text.strip(), 'interpretationProvider': data.get('interpretationProvider')}
    if not chat:
        if not scope.allowed(text):
            return None, _refusal(False)
        plan['guests'] = _rows(data.get('guests', []), MAX_GUESTS, ('id', 'name', 'family'))
        plan['tables'] = _rows(data.get('tables', []), MAX_TABLES, ('id', 'name'))
        _details(plan, data)
        return plan, None

    context = _context(data['conversation'])
    history = context['history']
    if re.fullmatch(r'(?:hi|hey|hello|help|namaste|thanks|thank you|what can you do)[.?!]*', query):
        return None, _answer(scope.REDIRECT)

    capacity = re.fullmatch(
        r'how many tables (?:do (?:i|we) need |are needed )?for (\d{1,5}) (?:people|guests)'
        r'[, ]+?(?:(?:with|at|if we seat) )?(\d{1,2}) (?:guests? |seats? |chairs? )?(?:per|at each) table[?.]?', query)
    if capacity:
        count, size = map(int, capacity.groups())
        if not 1 <= count <= MAX_GUESTS or not 1 <= size <= 30 or count > size * MAX_TABLES:
            return None, _answer('I can seat up to 5,000 guests at 1,000 tables with up to 30 chairs each.')
        tables = (count + size - 1) // size
        return None, _answer(f'For {count} guests at {size} per table, you’ll need {tables} '
                             f'{"table" if tables == 1 else "tables"}. That leaves {tables*size-count} spare seats.')

    candidates = []
    graph = None
    if 'graphKey' in data:
        graph = read_graph(owner, data)
        reply = guest_graph.answer(graph, text, history)
        if reply:
            return None, reply
    elif data.get('guests'):
        # Drafts saved before documents had graph keys have names only.
        rows = _rows(data['guests'], MAX_GUESTS, ('id', 'name', 'family'))
        graph = guest_graph.build_graph(rows)
    elif re.search(r'\b(?:who|which|how many|summari[sz]e|list|show)\b', query) and re.search(
            r'\b(?:guest list|rsvps?|pending|confirmed|declined|wheelchairs?|families|family|pdf)\b', query):
        return None, _answer('Attach your guest list so I can check those details.')

    if graph:
        try:
            candidates = guest_graph.retrieve(graph, text, history)
        except ValueError as exc:
            return None, _answer(str(exc))
        if 'graphKey' not in data:
            for item in candidates:
                item.pop('rsvp', None)

    sources = []
    if 'graphKey' in data:
        for g in candidates[:guest_graph.MAX_SOURCES]:
            source = {'ref': g['ref'], 'row': g['sourceRow']}
            if g.get('sourcePage'):
                source['page'] = g['sourcePage']
            sources.append(source)
    # Preserve all matched node indices for the explorer even if citations are truncated.
    evidence = {'sources': sources, 'graphMatches': [int(g['ref'][1:])-1 for g in candidates] if sources else []}
    changes = basic_edits.parse(text, context['state'], history, candidates)
    if changes is not None:
        return None, {'status': 'conversation', 'changes': changes, **evidence}
    if not scope.allowed(text, history, matched=bool(candidates)):
        return None, _refusal(True)
    plan.update(conversation=context, tables=[], **evidence,
                guests=[{'id': g['ref'], 'ref': g['ref'], 'name': g['name'], 'family': g['family']}
                        for g in candidates], hasUpload=bool(data.get('graphKey') or data.get('guests')))
    if len(json.dumps(plan, ensure_ascii=False)) > 24000:
        raise ValueError('That seating request is too large. Please use a smaller group or shorter rules.')
    return plan, None
