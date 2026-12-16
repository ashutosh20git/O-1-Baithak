import json
from pathlib import Path
import sys
from unittest.mock import Mock

import pytest
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from baithak import ai_jobs, ingestion
from baithak.limits import MAX_GUESTS, MAX_DOCUMENT_BYTES
from solver import solve


def test_full_capacity_preview():
    guests = [{'id': str(i), 'name': f'Guest {i}', 'warmRequired': i < 100,
               'wheelchair': i < 10} for i in range(MAX_GUESTS)]
    tables = [{'id': str(t), 'chairs': [{'id': f'{t}-{j}', 'warm': t < 10,
               'wheelchair': j == 0} for j in range(10)]} for t in range(500)]
    guests[-1]['pin'] = '498-2'
    rules = [{'type': 'together', 'guests': ['200','201']},
             {'type': 'fixed_table','guests': ['200'],'tableId': '499'},
             {'type': 'apart', 'guests': ['201','202']}]
    plan = dict(guests=guests, tables=tables, rules=rules)
    result = solve(plan)
    seats = result['assignments']
    assert len(seats) == len(set(seats.values())) == 5000
    assert seats['4999'] == '498-2'
    assert all(seats[str(i)].startswith('499-') for i in (200,201))
    assert not seats['202'].startswith('499-')
    assert all(int(seats[str(i)].split('-')[0]) < 10 for i in range(100))
    assert all(seats[str(i)].endswith('-0') for i in range(10))
    guests.append({'id':'extra'})
    assert solve(plan)['status'] == 'invalid'


def test_file_and_rows_boundaries():
    names = b'Name,Notes\n' + b''.join(b'Guest %d,' % i + b'x'*5230 + b'\n' for i in range(5000))
    data = names[:-1].ljust(MAX_DOCUMENT_BYTES, b' ')
    assert len(data) == 25 * 1024 * 1024
    assert len(ingestion.extract(data, 'list.csv')['guests']) == 5000
    with pytest.raises(ValueError, match='25 MiB'):
        ingestion.extract(data+b'x','list.csv')
    with pytest.raises(ValueError, match='5,000'):
        ingestion.extract(b'Guest\n' * 5001, 'list.txt')


def test_full_roster_reaches_worker(monkeypatch):
    monkeypatch.setenv('WORKER','test')
    monkeypatch.setenv('JOBS','test-jobs')
    client = Mock()
    monkeypatch.setattr(ai_jobs.boto3,'client',lambda _:client)
    guests = [{'id':str(i),'name':f'Person {i}','family':'Patel'} for i in range(5000)]
    response = ai_jobs.enqueue('user', {'plan':{'guests':guests}})
    assert response['statusCode'] == 202
    payload = client.invoke.call_args.kwargs['Payload']
    assert 240000 < len(payload) <= 1024 * 1024
    assert len(json.loads(payload)['plan']['guests']) == 5000
