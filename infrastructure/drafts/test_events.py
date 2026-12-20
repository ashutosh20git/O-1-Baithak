import io
import json
import sys
from pathlib import Path
import subprocess
from unittest.mock import Mock
from urllib.parse import parse_qs, urlparse

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import events


OWNER = 'a0000000-0000-0000-0000-000000000000'
USER = 'b0000000-0000-0000-0000-000000000000'
PLAN = dict(id='plan', name='Dinner', revision=2,
            guests=[dict(id='g', name='Ria', rsvp='confirmed', meal='rice', notes='private')],
            tables=[dict(id='t',name='Table 1',chairs=[dict(id='s')])], assignments={'g': 's'}, approvedRevision=1,
            approved={'g': 's'}, groups=[], rules=[], approvedSnapshot=dict(id='plan', revision=1,
                name='Approved dinner', guests=[dict(id='g', name='Ria', meal='salad',
                notes='private', interests=['private'], dietary={'unexpected': 'private'})],
                tables=[dict(id='t', name='Table 1', chairs=[dict(id='s')])], assignments={'g': 's'}))


@pytest.fixture
def store(monkeypatch):
    db, s3, socket = Mock(), Mock(), Mock()
    objects, rows = {}, {}
    for key in ('EVENTS', 'BUCKET', 'SOCKET'):
        monkeypatch.setenv(key, 'test')
    monkeypatch.setattr(events.boto3, 'client', lambda name, **k:
                        {'s3': s3, 'dynamodb': db, 'apigatewaymanagementapi': socket}[name])
    s3.put_object.side_effect = lambda Key, Body, **kw: objects.update({Key: Body})
    s3.get_object.side_effect = lambda Key, **kw: dict(Body=io.BytesIO(objects[Key]))

    def key(item):
        return item['pk']['S'], item['sk']['S']

    def transact(TransactItems):
        head = TransactItems[0]['Put']
        existing = rows.get(key(head['Item']))
        if existing:
            assert head['ConditionExpression'] == '#v = :v'
            assert head['ExpressionAttributeValues'][':v'] == existing['version']
        else:
            assert head['ConditionExpression'] == 'attribute_not_exists(pk)'
        for change in TransactItems:
            if 'Put' in change:
                db.put_item(**change['Put'])
            else:
                db.delete_item(**change['Delete'])

    def query(ExpressionAttributeValues, **kw):
        args = events.unpack(ExpressionAttributeValues)
        return dict(Items=[v for (pk, sk), v in rows.items() if pk == args[':p'] and sk.startswith(args[':s'])])

    db.get_item.side_effect = lambda Key, **kw: dict(Item=rows.get(key(Key), {}))
    db.delete_item.side_effect = lambda Key, **kw: dict(Attributes=rows.pop(key(Key), {}))
    db.put_item.side_effect = lambda Item, **kw: rows.update({key(Item): Item})
    db.query.side_effect = query
    db.transact_write_items.side_effect = transact
    return socket


def request(action, user=OWNER, status=200, **kw):
    result = events.handler({'requestContext': {'authorizer': {'jwt': {'claims': {'sub': user}}}},
                             'body': json.dumps(dict(action=action, **kw))}, None)
    assert result['statusCode'] == status, result
    return json.loads(result['body'])


def test_shared_events_and_stale_saves(store):
    assert events.handler({}, None)['statusCode'] == 401
    event = request('create', plan=PLAN)['id']
    request('create', plan=dict(PLAN, id='other', approvedSnapshot=dict(PLAN['approvedSnapshot'], id='other')))
    assert len(request('list')['events']) == 2
    request('open', USER, 403, id=event)
    request('member', id=event, account=USER, role='planner', version=1)
    assert request('list', USER)['events'][0]['invited']
    request('open', USER, 403, id=event)
    request('accept', USER, id=event, version=2)
    request('save', USER, id=event, plan=dict(PLAN, name='Edited'), version=3)
    request('save', status=409, id=event, plan=PLAN, version=3)
    assert request('open', id=event)['plan']['name'] == 'Edited'
    assert len(request('history', id=event)['history']) == 4
    assert request('restore', id=event, version=4, backup=1)['plan']['name'] == 'Dinner'
    request('member', USER, 403, id=event, account=USER, role='owner', version=5)
    request('member', id=event, account=USER, role='revoke', version=5)
    request('open', USER, 403, id=event)
    assert request('list', USER)['events'] == []


def test_restricted_access_and_immutable_approval(store):
    pending = dict(id=PLAN['id'], revision=PLAN['revision'], label='private proposal')
    event = request('create', plan=dict(PLAN, pendingReview=pending))['id']
    assert request('open', id=event)['plan']['pendingReview'] == pending
    request('member', id=event, account=USER, role='coordinator', version=1)
    request('accept', USER, id=event, version=2)
    for version, role in [(3,'coordinator'), (5,'family_editor'), (7,'venue_viewer')]:
        request('member', id=event, account=USER, role=role, version=version)
        snapshot = request('open', USER, id=event)
        assert 'private' not in json.dumps(snapshot)
        assert 'members' not in snapshot
        request('save', USER, 403, id=event, plan=PLAN, version=version+1)
        request('history', USER, 403, id=event)
        edit = dict(id=event, guestId='g', version=version+1)
        request('guest', USER, 403, **edit, field='notes', value='test')
        if role == 'coordinator':
            request('guest', USER, **edit, field='attendance', value='present')
            assert 'pendingReview' not in request('open', id=event)['plan']
        if role == 'family_editor':
            request('guest', USER, **edit, field='rsvp', value='declined')
        if role == 'venue_viewer':
            assert snapshot['plan']['guests'] == [dict(id='g', name='Ria', meal='salad', seat='Table 1 · 1')]
    current = request('open', id=event)['plan']
    assert not current['guests'][0]['present'] and current['assignments'] == {}
    assert current['approvedSnapshot'] == PLAN['approvedSnapshot']


def test_ticket_is_single_use_and_notification_contains_no_content(store):
    event = request('create', plan=PLAN)['id']
    url = request('subscribe', id=event)['url']
    ticket = parse_qs(urlparse(url).query)['ticket'][0]
    connect = dict(requestContext=dict(routeKey='$connect', connectionId='c'), queryStringParameters=dict(ticket=ticket))
    assert events.handler(connect, None)['statusCode'] == 200
    assert events.handler(connect, None)['statusCode'] == 403
    request('save', id=event, plan=PLAN, version=1)
    store.post_to_connection.assert_called_once_with(ConnectionId='c', Data=b'{"refresh":true}')


def test_real_planner_schema_and_shared_graph_authorization(store, monkeypatch):
    root = Path(__file__).resolve().parents[2]
    monkeypatch.syspath_prepend(str(root / 'services' / 'solver'))
    monkeypatch.setenv('SHARED_EVENTS', 'test')
    from baithak import chat
    source = """import {practice} from './apps/web/components/operations.mjs';
        const p = practice();
        p.chat.document = {guests:p.guests, fileName:'dinner.csv', graphKey:'a'.repeat(32), key:'private-upload'};
        console.log(JSON.stringify(p));"""
    plan = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', source], cwd=root))
    event = request('create', plan=plan)['id']
    request('member', id=event, account=USER, role='planner', version=1)
    request('accept', USER, id=event, version=2)
    copy = request('open', USER, id=event)['plan']
    assert copy['id'] == plan['id'] and copy['assignments'] == plan['assignments']
    document = copy['chat']['document']
    assert 'key' not in document and document['graphKey'].startswith('shared:' + event + ':')
    payload = dict(graphKey=document['graphKey'])
    graph = chat.read_graph(USER, payload)
    assert len(graph['guests']) == 400 and len(graph['rsvp']['confirmed']) == 397
    assert 'meal' not in graph['guests'][0] and 'interests' not in graph['guests'][0]
    request('member', id=event, account=USER, role='venue_viewer', version=3)
    with pytest.raises(ValueError, match='unavailable'):
        chat.read_graph(USER, payload)
    venue = request('open', USER, id=event)['plan']
    assert len(venue['guests']) == 397 and 'chat' not in venue
    assert all('family' not in g and 'pin' not in g and g['seat'] for g in venue['guests'])


def test_door_checkins_are_idempotent_and_ordered(store):
    """Ledger L06-L12: retries, out-of-order delivery and offline replay at the door."""
    import time
    event = request('create', plan=PLAN)['id']
    request('member', id=event, account=USER, role='coordinator', version=1)
    request('accept', USER, id=event, version=2)
    now = int(time.time())
    mark = dict(id=event, guestId='g', field='attendance', version=3)
    first = request('guest', USER, **mark, value='present', observedAt=now - 60, requestId='door-1-aaaa')
    assert first['version'] == 4
    # The same tap retried: stored once, version unchanged.
    again = request('guest', USER, **mark, value='present', observedAt=now - 60, requestId='door-1-aaaa')
    assert again['ignored'] == 'duplicate' and again['version'] == 4
    # Another door marks absent later; then an older offline tap is replayed with a stale version.
    request('guest', USER, **dict(mark, version=4), value='absent', observedAt=now - 10, requestId='door-2-bbbb')
    late = request('guest', USER, **mark, value='present', observedAt=now - 30, requestId='door-1-cccc')
    assert late['ignored'] == 'stale'
    guest = request('open', id=event)['plan']['guests'][0]
    assert guest['attendance'] == 'absent' and guest['attendanceUpdatedAt'] == now - 10
    # Without a tap time a stale version is still refused.
    request('guest', USER, 409, **dict(mark, version=3), value='present')
    # A tap time never widens what a coordinator may change.
    request('guest', USER, 403, **dict(mark, guestId='nobody'), value='present', observedAt=now)
    request('guest', USER, 409, **dict(mark, field='rsvp'), value='declined', observedAt=now)
