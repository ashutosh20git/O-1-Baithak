import json
import os
import urllib.request
import uuid
import boto3
import pytest
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from test_seating import scenario

@pytest.mark.skipif(os.environ.get('RUN_LOCAL_INTEGRATION') != '1', reason='Requires local API and Floci')
def test_upload_and_import_csv_through_local_services():
    boundary = 'baithak-' + uuid.uuid4().hex
    content = b'Name,Family,RSVP,Meal\nRaj,Sharma,confirmed,Jain\nRaj,Mehta,confirmed,Vegetarian\n'
    body = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="guests.csv"\r\nContent-Type: text/csv\r\n\r\n'.encode() + content + f'\r\n--{boundary}--\r\n'.encode())
    request = urllib.request.Request('http://127.0.0.1:4000/api/documents', data=body, headers={'Content-Type': f'multipart/form-data; boundary={boundary}'})
    uploaded = json.load(urllib.request.urlopen(request))
    key = uploaded['key']
    parsed = {}
    assert key.startswith('documents/') and key.endswith('.csv')
    try:
        request = urllib.request.Request('http://127.0.0.1:5000/api/import', data=json.dumps({'key': key}).encode(), headers={'Content-Type': 'application/json'})
        parsed = json.load(urllib.request.urlopen(request))
        assert [g['name'] for g in parsed['guests']] == ['Raj', 'Raj']
        assert parsed['guests'][0]['id'] != parsed['guests'][1]['id']
        assert parsed['guests'][0]['meal'] == 'Jain'
        assert parsed['graphKey']
    finally:
        s3 = boto3.client('s3', endpoint_url='http://127.0.0.1:4566', region_name='us-east-1', aws_access_key_id='test', aws_secret_access_key='test')
        s3.delete_object(Bucket='baithak-documents-local', Key=key)
        if parsed.get('graphKey'):
            s3.delete_object(Bucket='baithak-documents-local', Key=f"graphs/local/{parsed['graphKey']}.json")

@pytest.mark.skipif(os.environ.get('RUN_LOCAL_INTEGRATION') != '1', reason='Requires local Floci')
def test_workflow_worker_uses_only_opaque_s3_references(monkeypatch):
    from workflow_handler import handler
    monkeypatch.setenv('S3_BUCKET', 'baithak-documents-local')
    monkeypatch.setenv('S3_ENDPOINT', 'http://127.0.0.1:4566')
    monkeypatch.setenv('AWS_ACCESS_KEY_ID', 'test')
    monkeypatch.setenv('AWS_SECRET_ACCESS_KEY', 'test')
    monkeypatch.setenv('AWS_REGION', 'us-east-1')
    s3 = boto3.client('s3', endpoint_url='http://127.0.0.1:4566', region_name='us-east-1', aws_access_key_id='test', aws_secret_access_key='test')
    key = f'plans/test/{uuid.uuid4().hex}.json'
    plan = {'guests': [{'id':'g1','name':'Private Name','rsvp':'confirmed'}], 'tables':[{'id':'t1','chairs':[{'id':'c1'}]}], 'rules':[]}
    s3.put_object(Bucket='baithak-documents-local', Key=key, Body=json.dumps(plan).encode())
    result_key = None
    try:
        response = handler({'planKey': key}, None)
        result_key = response['resultKey']
        assert response['status'] in ('optimal', 'feasible')
        assert 'Private Name' not in json.dumps(response)
        result = json.loads(s3.get_object(Bucket='baithak-documents-local', Key=result_key)['Body'].read())
        assert result['assignments'] == {'g1':'c1'}
    finally:
        s3.delete_object(Bucket='baithak-documents-local', Key=key)
        if result_key: s3.delete_object(Bucket='baithak-documents-local', Key=result_key)

@pytest.mark.skipif(os.environ.get('RUN_LOCAL_INTEGRATION') != '1', reason='Requires local solver API')
def test_400_guest_repair_through_http():
    request = urllib.request.Request('http://127.0.0.1:5000/api/solve', data=json.dumps(scenario()).encode(), headers={'Content-Type':'application/json', 'Origin':'http://localhost:3000'})
    with urllib.request.urlopen(request, timeout=30) as response:
        assert response.headers['Access-Control-Allow-Origin'] == 'http://localhost:3000'
        result = json.load(response)
    assert result['status'] == 'optimal'
    assert result['tableMoves'] == 1
    assert len(set(result['assignments'].values())) == 400
