"""Bounded S3 reads and encrypted proposal writes."""
import os
import boto3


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
