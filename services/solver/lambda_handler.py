import json
from service import dispatch

def handler(event, context):
    try:
        path = event.get('rawPath') or event.get('path') or '/api/solve'
        body = json.loads(event.get('body') or '{}') if 'body' in event else event
        status, result = dispatch(path, body)
        return {'statusCode': status, 'headers': {'Content-Type': 'application/json'}, 'body': json.dumps(result)}
    except (ValueError, KeyError, TypeError) as exc:
        return {'statusCode': 400, 'headers': {'Content-Type': 'application/json'}, 'body': json.dumps({'error': str(exc)})}
