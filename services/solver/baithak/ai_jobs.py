"""Authenticated interpretation requests with short-lived, owner-scoped results."""
import json
import os
import re
import time
import uuid

import boto3
from botocore.exceptions import BotoCoreError, ClientError

if __package__:
    from .ai import interpret
    from .limits import MAX_GUESTS, MAX_TABLES
else:
    from ai import interpret
    from limits import MAX_GUESTS, MAX_TABLES


def reply(code, value):
    return {'statusCode': code, 'headers': {'Content-Type': 'application/json', 'Cache-Control': 'no-store'},
            'body': json.dumps(value)}


def routing():
    value = boto3.client('ssm').get_parameter(Name=os.environ['ROUTING'])['Parameter']['Value']
    config = json.loads(value)
    provider = config['provider']
    models = list(dict.fromkeys(filter(None, [config['primary'], config.get('fallback')])))
    if not models or provider not in ('gemini', 'bedrock'):
        raise ValueError('Invalid routing')
    pattern = r'gemini-[a-z0-9.-]+' if provider == 'gemini' else r'amazon\.nova-(lite|pro)-v1:0'
    if any(not re.fullmatch(pattern, model) for model in models):
        raise ValueError('Invalid model')
    return {'provider': provider, 'models': models}


def handler(event, context):
    owner = event.get('requestContext', {}).get('authorizer', {}).get('jwt', {}).get('claims', {}).get('sub')
    if not owner:
        return reply(401, {})
    try:
        data = json.loads(event.get('body') or '{}')
        if data.get('action') == 'poll':
            job = data['job']
            if not re.fullmatch('[0-9a-f]{32}', job):
                return reply(400, {})
            item = boto3.client('dynamodb').get_item(TableName=os.environ['JOBS'],
                Key={'job': {'S': owner + '/' + job}}, ConsistentRead=True).get('Item')
            if not item:
                return reply(202, {'job': job})
            if int(item['expires']['N']) <= time.time():
                return reply(410, {'error': 'Suggestions expired. Please retry.'})
            result = json.loads(item['result']['S'])
            return reply(422 if 'error' in result else 200, result)
        if 'audio' in data or data.get('action') not in (None, 'config'):
            return reply(400, {'error': 'Only text instructions are supported.'})
        route = routing()
        if data.get('action') == 'config':
            return reply(200, route)
        if data.get('interpretationProvider') != route['provider']:
            return reply(409, {'error': 'The AI provider changed. Review it and try again.'})
        plan = {k: data[k] for k in ('interpretationProvider', 'requirements', 'guests', 'tables')}
        if (not isinstance(plan['requirements'], str) or not 1 <= len(plan['requirements'].strip()) <= 10000
                or not isinstance(plan['guests'], list) or len(plan['guests']) > MAX_GUESTS
                or not isinstance(plan['tables'], list) or len(plan['tables']) > MAX_TABLES):
            return reply(400, {'error': 'Invalid seating request.'})
        for group, fields in [('guests', ('id','name','family')), ('tables', ('id','name'))]:
            plan[group] = [{key: row.get(key, '') for key in fields} for row in plan[group]]
        if 'conversation' in data:
            if not isinstance(data['conversation'], dict):
                return reply(400, {'error':'Invalid conversation.'})
            plan['conversation'] = data['conversation']
        return enqueue(owner, {'route': route, 'plan': plan})
    except (AttributeError, KeyError, TypeError, ValueError):
        return reply(400, {'error': 'Invalid request or model configuration.'})


def enqueue(owner, work):
    job = uuid.uuid4().hex
    payload = json.dumps({'job': owner + '/' + job, **work}, ensure_ascii=False, separators=(',',':')).encode()
    if len(payload) > 1024 * 1024:
        return reply(413, {'error': 'The request is too large for AI interpretation.'})
    boto3.client('lambda').invoke(FunctionName=os.environ['WORKER'], InvocationType='Event', Payload=payload)
    return reply(202, {'job': job})


def worker(event, context):
    route = event['route']
    failure = {'error': 'I could not read the seating details. Please retry or rephrase the last message.'}
    result = failure
    for i, model in enumerate(route['models']):
        try:
            options = {'gemini_model': model} if route['provider'] == 'gemini' else {'model_id': model}
            suggestion = interpret(event['plan'], **options)
            result = dict(suggestion, model=model, fallbackUsed=i > 0)
            break
        except (ValueError, KeyError, AttributeError, TypeError, BotoCoreError, ClientError) as exc:
            print('Interpretation failed', model, type(exc).__name__)
    store(event['job'], result)


def store(job, result):
    text = json.dumps(result, ensure_ascii=False)
    if len(text.encode()) > 380000:
        text = json.dumps({'error': 'The suggestion is too large.'})
    boto3.client('dynamodb').put_item(TableName=os.environ['JOBS'], Item={
        'job': {'S': job}, 'result': {'S': text},
        'expires': {'N': str(int(time.time()) + 900)}})
