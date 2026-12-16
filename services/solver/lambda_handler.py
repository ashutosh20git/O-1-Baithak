import json
from service import dispatch

def handler(event, context):
    try:
        path = event.get('rawPath') or event.get('path') or '/api/solve'
        body = json.loads(event.get('body') or '{}') if 'body' in event else event
        owner = event.get('requestContext', {}).get('authorizer', {}).get('jwt', {}).get('claims', {}).get('sub')
        if path in ('/api/import', '/api/interpret', '/api/profiles', '/api/replacements') and not owner:
            return {'statusCode': 401, 'body': ''}
        status, result = dispatch(path, body, owner=owner)
        return {'statusCode': status, 'headers': {'Content-Type': 'application/json'}, 'body': json.dumps(result)}
    except (ValueError, KeyError, TypeError) as exc:
        return {'statusCode': 400, 'headers': {'Content-Type': 'application/json'}, 'body': json.dumps({'error': str(exc)})}
