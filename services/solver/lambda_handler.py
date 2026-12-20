import json
import os
from service import dispatch, import_job, jobs, run_import


def start_async(context):
    """On Lambda a thread would stop when the response returns, so the job runs in its own invocation."""
    def start(job):
        import boto3
        boto3.client('lambda').invoke(FunctionName=context.invoked_function_arn, InvocationType='Event',
                                      Payload=json.dumps({'importJob': job}).encode())
    return start


def handler(event, context):
    try:
        if 'importJob' in event:
            # Our own asynchronous invocation. A failed run is retried by the job record, not by Lambda.
            outcome = jobs().run(str(event['importJob']), getattr(context, 'aws_request_id', os.urandom(8).hex()), run_import)
            return {'state': outcome and outcome['state']}
        path = event.get('rawPath') or event.get('path') or '/api/solve'
        body = json.loads(event.get('body') or '{}') if 'body' in event else event
        owner = event.get('requestContext', {}).get('authorizer', {}).get('jwt', {}).get('claims', {}).get('sub')
        if path in ('/api/import', '/api/import-jobs', '/api/interpret', '/api/profiles', '/api/replacements') and not owner:
            return {'statusCode': 401, 'body': ''}
        if path == '/api/import-jobs':
            status, result = import_job(owner, body, start=start_async(context))
        else:
            status, result = dispatch(path, body, owner=owner)
        return {'statusCode': status, 'headers': {'Content-Type': 'application/json'}, 'body': json.dumps(result)}
    except (ValueError, KeyError, TypeError) as exc:
        return {'statusCode': 400, 'headers': {'Content-Type': 'application/json'}, 'body': json.dumps({'error': str(exc)})}
