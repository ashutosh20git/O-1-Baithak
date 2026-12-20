"""Shared event snapshots. Membership, plan and access edits share one version."""
import gzip
import hashlib
import json
import os
import re
import secrets
import time
import uuid

import boto3
from boto3.dynamodb.types import TypeDeserializer, TypeSerializer
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from permissions import AUDIENCES, ROLES, apply_family, can, projection, valid_approval


EDITORS = ('owner', 'planner')
MAX_BYTES = 4_000_000
ACCOUNT = r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'


def reply(code, **data):
    return {'statusCode': code, 'headers': {'Content-Type': 'application/json', 'Cache-Control': 'no-store'},
            'body': json.dumps(data, ensure_ascii=False, separators=(',', ':'))}


def pack(row):
    return TypeSerializer().serialize(row)['M']


def unpack(item):
    return TypeDeserializer().deserialize({'M': item})


class Store:
    def __init__(self):
        self.db = boto3.client('dynamodb')
        self.table = os.environ['EVENTS']

    def get(self, pk, sk='head'):
        result = self.db.get_item(TableName=self.table, Key=pack(dict(pk=pk, sk=sk)), ConsistentRead=True)
        return unpack(result.get('Item', {}))

    def rows(self, pk, prefix, limit=100):
        result = self.db.query(TableName=self.table, ConsistentRead=True,
            KeyConditionExpression='pk = :p AND begins_with(sk, :s)',
            ExpressionAttributeValues=pack({':p': pk, ':s': prefix}), ScanIndexForward=False, Limit=limit)
        return [unpack(item) for item in result['Items']]

    def read(self, head):
        response = boto3.client('s3').get_object(Bucket=os.environ['BUCKET'], Key=head['file'])
        with response['Body'] as stream:
            return json.loads(gzip.decompress(stream.read()))

    def commit(self, head, actor, action, plan=None, target=None):
        # Upload to a unique key first. Only the CAS winner can publish its pointer.
        if plan is not None:
            # Never pass a private upload handle between accounts. For an editor
            # the chat backend can rebuild the graph from this authorized copy.
            head.pop('graph', None)
            document = (plan.get('chat') or {}).get('document')
            if document:
                document.pop('key', None)
                document.pop('graphKey', None)
                roster = document.get('guests')
                if not isinstance(roster, list) or len(roster) > 5000:
                    return reply(400, error='Check the guest list.')
                if roster:
                    raw = json.dumps(roster, sort_keys=True, ensure_ascii=False).encode()
                    digest = hashlib.sha256(raw).hexdigest()[:32]
                    document['graphKey'] = head['graph'] = f"shared:{head['pk'][6:]}:{digest}"
            raw = json.dumps(plan, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()
            if len(raw) > MAX_BYTES:
                return reply(413, error='Shared plans support up to 4 MB per revision.')
            path = 'shared/' + head['pk'] + '/' + uuid.uuid4().hex + '.json.gz'
            boto3.client('s3').put_object(Bucket=os.environ['BUCKET'], Key=path,
                Body=gzip.compress(raw, compresslevel=3), ServerSideEncryption='AES256')
            head.update(file=path, name=str(plan.get('name') or 'Wedding')[:120])
        old = int(head['version'])
        head['version'] = old + 1
        condition = {'ConditionExpression': 'attribute_not_exists(pk)'}
        if old:
            condition = {'ConditionExpression': '#v = :v', 'ExpressionAttributeNames': {'#v': 'version'},
                         'ExpressionAttributeValues': pack({':v': old})}
        audit = dict(pk=head['pk'], sk=f"rev#{old+1:016}", actor=actor, action=action,
                     version=old+1, saved=int(time.time()), file=head['file'], target=target)
        writes = [{'Put': dict(TableName=self.table, Item=pack(head), **condition)},
                  {'Put': dict(TableName=self.table, Item=pack(audit))}]
        if target:
            key = dict(pk='user#' + target, sk=head['pk'])
            if target in head['members'] or target in head.get('invites', {}):
                writes.append({'Put': dict(TableName=self.table, Item=pack(key))})
            else:
                writes.append({'Delete': dict(TableName=self.table, Key=pack(key))})
        self.db.transact_write_items(TransactItems=writes)
        self.notify(head)
        return None

    def subscribe(self, pk, actor):
        ticket = secrets.token_urlsafe(32)
        self.db.put_item(TableName=self.table, Item=pack(dict(pk='ticket#' + ticket, sk='once',
            event=pk, actor=actor, expires=int(time.time()) + 45)))
        return reply(200, url='wss://' + os.environ['SOCKET'] + '?ticket=' + ticket)

    def connect(self, ticket, connection):
        if not re.fullmatch(r'[\w-]{43}', ticket):
            return reply(403)
        result = self.db.delete_item(TableName=self.table,
            Key=pack(dict(pk='ticket#' + ticket, sk='once')), ReturnValues='ALL_OLD')
        token = unpack(result.get('Attributes', {}))
        if token.get('expires', 0) <= time.time() or token['actor'] not in self.get(token['event'])['members']:
            return reply(403)
        self.db.put_item(TableName=self.table, Item=pack(dict(pk=token['event'], sk='ws#' + connection,
            actor=token['actor'], expires=int(time.time()) + 7200)))
        return reply(200)

    def notify(self, head):
        # Only an invalidation is pushed. Every read rechecks current membership.
        try:
            sockets = self.rows(head['pk'], 'ws#')
            if not sockets:
                return
            manager = boto3.client('apigatewaymanagementapi', endpoint_url='https://' + os.environ['SOCKET'],
                config=Config(connect_timeout=1, read_timeout=1, retries={'max_attempts': 0}))
            for socket in sockets:
                if socket['expires'] < time.time():
                    continue
                key = pack(dict(pk=head['pk'], sk=socket['sk']))
                try:
                    manager.post_to_connection(ConnectionId=socket['sk'][3:], Data=b'{"refresh":true}')
                    if socket['actor'] not in head['members']:
                        self.db.delete_item(TableName=self.table, Key=key)
                except manager.exceptions.GoneException:
                    self.db.delete_item(TableName=self.table, Key=key)
        except (BotoCoreError, ClientError):
            # The save already succeeded. Clients also check for missed changes.
            print('Could not deliver a shared event notification.')


def observed_at(data):
    """When the coordinator tapped, in whole seconds. Only a plausible time is trusted."""
    value = data.get('observedAt')
    if type(value) is not int or not time.time() - 86400 * 3 < value <= time.time() + 300:
        return None
    return value


def update_guest(plan, role, data):
    guest = next((g for g in plan['guests'] if g['id'] == data.get('guestId')), None)
    if guest is None:
        return False
    field, value = data.get('field'), data.get('value')
    if role == 'coordinator' and field == 'attendance' and value in ('expected', 'present', 'absent', 'cancelled'):
        if value == 'present' and guest.get('rsvp') != 'confirmed':
            return False
        observed = observed_at(data)
        request_id = data.get('requestId')
        seen = plan.setdefault('attendanceRequests', [])
        if isinstance(request_id, str) and request_id in seen:
            return 'duplicate'
        if observed is not None and observed < guest.get('attendanceUpdatedAt', 0):
            return 'stale'  # A newer mark from another door already stands.
        if isinstance(request_id, str) and re.fullmatch(r'[\w-]{8,64}', request_id):
            seen.append(request_id)
            del seen[:-500]
        guest.update(attendance=value, present=value == 'present',
                     attendanceUpdatedAt=observed if observed is not None else int(time.time()))
    elif role == 'family_editor' and field in ('meal', 'dietary') and isinstance(value, str) and len(value) <= 200:
        guest[field] = value.strip()
    elif role == 'family_editor' and field == 'rsvp' and value in ('pending', 'confirmed', 'declined'):
        if value != 'confirmed':
            if guest.get('pin'):
                return False
            plan.get('assignments', {}).pop(guest['id'], None)
            if guest.get('present'):
                guest.update(attendance='expected', present=False)
        elif guest.get('attendance') == 'cancelled':
            guest.update(attendance='expected', present=False)
        guest['rsvp'] = value
    else:
        return False
    plan['revision'] += 1
    return True


def dispatch(store, actor, data):
    action = data['action']
    if action == 'list':
        events = []
        for entry in store.rows('user#' + actor, 'event#'):
            h = store.get(entry['sk'])
            role = h.get('members', {}).get(actor)
            invitation = h.get('invites', {}).get(actor)
            if h.get('archived') and role != 'owner':
                continue
            if invitation or can(role, 'event.read'):
                events.append(dict(id=h['pk'][6:], role=role or invitation, invited=bool(invitation),
                    version=int(h['version']), archived=bool(h.get('archived')),
                    name=h['name'] if role and role != 'venue_viewer' else 'Shared event ' + h['pk'][-6:]))
        return reply(200, events=events, actor=actor)
    if action == 'create':
        head = dict(pk='event#' + uuid.uuid4().hex, sk='head', version=0, members={actor: 'owner'})
    else:
        if not re.fullmatch('[0-9a-f]{32}', data['id']):
            return reply(400)
        head = store.get('event#' + data['id'])
    role = head.get('members', {}).get(actor)
    if head.get('archived') and (role != 'owner' or action not in ('archive','open')):
        return reply(403, error='This shared event is archived.')
    intended = head.get('invites', {}).get(actor)
    if not can(role, 'event.read') and not (intended in ROLES and action in ('accept', 'decline')):
        return reply(403, error='This account no longer has access.')
    if action == 'subscribe':
        return store.subscribe(head['pk'], actor)
    if action == 'open' and data.get('version') == head['version']:
        return reply(200, unchanged=True)
    if action == 'history':
        if not can(role, 'activity.read'):
            return reply(403, error='Only planners can open event history.')
        return reply(200, history=[dict(version=int(r['version']), saved=int(r['saved']),
            action=r['action'], actor=r['actor']) for r in store.rows(head['pk'], 'rev#', 30)])
    # Door check-ins change one guest's field on a fresh read, so an older client version is safe.
    # Every other write must start from the current version.
    merge = action == 'guest' and data.get('field') == 'attendance' and observed_at(data) is not None
    if action != 'open' and not merge and (type(data.get('version', 0)) is not int or data.get('version', 0) != head['version']):
        return reply(409, error='Another editor saved a newer version. Reopen the shared plan to review it.')

    target = None
    plan = None
    if action == 'report':
        audience = data.get('audience')
        if not can(role, 'report.export') or audience not in AUDIENCES[role]:
            return reply(403, error='This role cannot open that report.')
        plan = store.read(head)
        if not plan.get('approvedSnapshot') or data.get('revision') != plan.get('approvedRevision'):
            return reply(409, error='Open the current approved version before exporting.')
        store.db.put_item(TableName=store.table, Item=pack(dict(pk=head['pk'], sk='log#'+uuid.uuid4().hex,
            actor=actor, action='document_exported', revision=plan['approvedRevision'],
            result='success', audience=audience, saved=int(time.time()))))
        return reply(200, report=projection(plan, role, audience))
    if action in ('create', 'save') and can(role, 'plan.edit'):
        plan = data['plan']
        if (not isinstance(plan, dict) or not isinstance(plan.get('id'), str)
                or type(plan.get('revision')) is not int or not isinstance(plan.get('guests'), list)
                or not isinstance(plan.get('tables'), list)):
            return reply(400, error='Invalid event plan.')
        if not valid_approval(plan):
            return reply(422, error='Check the approved chart, mandatory seating rules and pending instructions.')
        if action == 'create':
            head['planId'], target = plan['id'], actor
        elif plan['id'] != head['planId']:
            return reply(400, error='This is a different local event.')
        else:
            previous = store.read(head)
            if (previous.get('approvedRevision') == plan.get('approvedRevision')
                    and previous.get('approvedSnapshot') != plan.get('approvedSnapshot')):
                return reply(409, error='Approve edits in a new revision. The published version is locked.')
    elif action == 'member' and can(role, 'access.manage'):
        target = data['account'].lower()
        grant = data['role']
        if not re.fullmatch(ACCOUNT, target) or target == actor or grant not in (*ROLES, 'revoke'):
            return reply(400, error='Use a different signed-in account code and a supported role.')
        invites = head.setdefault('invites', {})
        if head.get('transfer') == target:
            head.pop('transfer')
        if grant == 'revoke':
            head['members'].pop(target, None)
            invites.pop(target, None)
        elif target in head['members']:
            head['members'][target] = grant
        else:
            invites[target] = grant
    elif action in ('accept', 'decline') and intended in ROLES:
        target = actor
        head['invites'].pop(actor)
        if action == 'accept':
            head['members'][actor] = role = intended
    elif action == 'transfer' and can(role, 'ownership.transfer'):
        target = data['account']
        if target == actor or target not in head['members']:
            return reply(400, error='Choose another active collaborator.')
        head['transfer'] = target
    elif action == 'acceptOwnership' and actor == head.get('transfer'):
        previous = next(k for k, r in head['members'].items() if r == 'owner')
        head['members'][previous] = 'planner'
        head['members'][actor] = role = 'owner'
        head.pop('transfer')
    elif action == 'cancelTransfer' and (role == 'owner' or actor == head.get('transfer')):
        head.pop('transfer', None)
    elif action == 'archive' and can(role, 'event.archive') and type(data.get('archived')) is bool:
        head['archived'] = data['archived']
    elif action == 'family' and role == 'family_editor':
        plan = store.read(head)
        apply_family(plan, data['patch'])
    elif action == 'guest':
        plan = store.read(head)
        outcome = update_guest(plan, role, data)
        if not outcome:
            return reply(403, error='This edit requires a planner. Check for an existing pin.')
        if outcome in ('duplicate', 'stale'):
            return reply(200, id=head['pk'][6:], version=int(head['version']), role=role, ignored=outcome,
                         plan=projection(plan, role), approvedRevision=plan.get('approvedRevision'))
    elif action == 'restore' and can(role, 'plan.checkpoint'):
        archived = store.get(head['pk'], f"rev#{int(data['backup']):016}")
        if not archived:
            return reply(404)
        plan = store.read(archived)
        plan['revision'] = store.read(head)['revision'] + 1
    elif action != 'open':
        return reply(403, error='Your role cannot do that.')
    if action != 'open':
        if plan is not None and action in ('guest', 'family', 'restore'):
            plan.pop('pendingReview', None)
            if plan.get('chat'):
                plan['chat']['scene'] = None
        error = store.commit(head, actor, action, plan, target)
        if error:
            return error
    if action == 'decline':
        return reply(200, declined=True)
    result = dict(id=head['pk'][6:], version=int(head['version']), role=role,
                  offered=head.get('transfer') == actor, archived=bool(head.get('archived')))
    if can(role, 'access.read'):
        result['members'] = head['members']
        result['invites'] = head.get('invites', {})
        result['transfer'] = head.get('transfer')
    if action in ('open', 'guest', 'restore', 'accept', 'acceptOwnership', 'family', 'cancelTransfer'):
        plan = plan or store.read(head)
        result['plan'] = projection(plan, role)
        result['approvedRevision'] = plan.get('approvedRevision')
    return reply(200, **result)


def handler(event, context):
    request = event.get('requestContext', {})
    try:
        if request.get('routeKey') == '$connect':
            ticket = (event.get('queryStringParameters') or {}).get('ticket', '')
            return Store().connect(ticket, request['connectionId'])
        actor = request.get('authorizer', {}).get('jwt', {}).get('claims', {}).get('sub')
        if not actor:
            return reply(401)
        return dispatch(Store(), actor, json.loads(event['body']))
    except (TypeError, KeyError, AttributeError, ValueError, RecursionError):
        return reply(400, error='Check the shared event request.')
    except ClientError as exc:
        if exc.response['Error']['Code'] == 'TransactionCanceledException':
            return reply(409, error='Your save conflicted with another change. Reopen the event.')
        return reply(503, error='Shared storage is unavailable. Please retry.')
