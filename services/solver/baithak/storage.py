"""Bounded S3 reads and encrypted JSON writes."""
import hashlib
import json
import os
import re
import boto3
from botocore.exceptions import ClientError

GRAPH_BYTES = 4 * 1024 * 1024


def graph_path(owner, key):
    if not isinstance(key, str) or not re.fullmatch(r'[a-f0-9]{32}', key):
        raise ValueError('Invalid guest list reference.')
    return f'graphs/{owner or "local"}/{key}.json'


class Storage:
    def __init__(self, bucket):
        self._bucket = bucket
        options = {'region_name': os.environ.get('AWS_REGION', 'us-east-1')}
        if os.environ.get('S3_ENDPOINT'):
            options['endpoint_url'] = os.environ['S3_ENDPOINT']
        self._client = boto3.client('s3', **options)

    def read(self, key, count):
        obj = self._client.get_object(Bucket=self._bucket, Key=key)
        try:
            return obj['Body'].read(count)
        finally:
            obj['Body'].close()

    def write_json(self, key, data):
        self._client.put_object(Bucket=self._bucket, Key=key, Body=data,
                                ContentType='application/json', ServerSideEncryption='AES256')

    def save_graph(self, owner, document_key, data, graph):
        # Re-importing identical bytes from the same upload reuses the same graph.
        digest = hashlib.sha256(document_key.encode())
        digest.update(data)
        key = digest.hexdigest()[:32]
        payload = json.dumps(graph, ensure_ascii=False, separators=(',', ':')).encode()
        if len(payload) > GRAPH_BYTES:
            raise ValueError('The extracted guest data is too large. Shorten the guest list fields.')
        self.write_json(graph_path(owner, key), payload)
        return key

    def load_graph(self, owner, key):
        try:
            data = self.read(graph_path(owner, key), GRAPH_BYTES + 1)
        except ClientError as exc:
            if exc.response['Error']['Code'] in ('AccessDenied', 'NoSuchKey', '403', '404'):
                raise ValueError('Guest list unavailable. Please reattach the file.') from exc
            raise
        if len(data) > GRAPH_BYTES:
            raise ValueError('Guest graph exceeds the size limit.')
        return json.loads(data)
