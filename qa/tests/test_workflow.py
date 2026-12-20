"""The seating Step Functions workflow, run offline from the template's own definition."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services' / 'solver'))
sys.path.insert(0, str(ROOT / 'qa'))
from stepfunctions import TaskError, run  # noqa: E402
import workflow_handler  # noqa: E402

SYSTEM = '/usr/bin/python3'


@pytest.fixture(scope='module')
def template():
    probe = subprocess.run([SYSTEM, '-c', 'import yaml'], capture_output=True) if shutil.which(SYSTEM) else None
    if probe is None or probe.returncode:
        pytest.skip('Reading the template needs an interpreter with PyYAML; none is installed here.')
    out = subprocess.run([SYSTEM, str(ROOT / 'qa' / 'scripts' / 'template_json.py'), str(ROOT / 'infrastructure' / 'template.yaml')],
                         capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


class Memory:
    """In-memory stand-in for baithak.storage.Storage."""
    objects = {}

    def __init__(self, bucket):
        self.bucket = bucket

    def read(self, key, limit):
        return Memory.objects[key][:limit]

    def write_json(self, key, body):
        Memory.objects[key] = body


@pytest.fixture
def worker(monkeypatch):
    monkeypatch.setattr(workflow_handler, 'Storage', Memory)
    monkeypatch.setenv('S3_BUCKET', 'test-bucket')
    Memory.objects = {'plans/w1/p1.json': json.dumps({
        'guests': [{'id': f'g{i}', 'name': f'G{i}', 'rsvp': 'confirmed'} for i in range(6)],
        'tables': [{'id': f't{t}', 'chairs': [{'id': f't{t}c{c}'} for c in range(4)]} for t in range(2)],
        'rules': [{'type': 'together', 'guests': ['g0', 'g1']}]}).encode()}
    parked = []

    def tasks(fail_first=(), always=None):
        calls = {'n': 0}

        def invoke(params):
            calls['n'] += 1
            if always:
                raise TaskError(always)
            if calls['n'] <= len(fail_first):
                raise TaskError(fail_first[calls['n'] - 1])
            try:
                return {'StatusCode': 200, 'Payload': workflow_handler.handler(params['Payload'], None)}
            except Exception as exc:  # a function error reaches Step Functions under its exception name
                raise TaskError(type(exc).__name__, str(exc))
        return {'arn:aws:states:::lambda:invoke': invoke,
                'arn:aws:states:::sqs:sendMessage': lambda params: parked.append(params) or {'MessageId': 'm1'}}, calls
    return tasks, parked


def definition(template):
    return template['Resources']['SeatingWorkflow']['Properties']['Definition']


def test_a_plan_is_solved_and_the_proposal_stored(template, worker):
    tasks, parked = worker
    handlers, calls = tasks()
    status, output, trace = run(definition(template), {'planKey': 'plans/w1/p1.json'}, handlers)
    assert status == 'SUCCEEDED' and output['status'] in ('feasible', 'optimal') and calls['n'] == 1
    stored = json.loads(Memory.objects[output['resultKey']])
    assert stored['assignments']['g0'][:2] == stored['assignments']['g1'][:2]
    assert parked == []


def test_platform_faults_retry_with_backoff_then_succeed(template, worker):
    tasks, parked = worker
    handlers, calls = tasks(fail_first=['Lambda.TooManyRequestsException', 'Lambda.ServiceException'])
    status, output, trace = run(definition(template), {'planKey': 'plans/w1/p1.json'}, handlers)
    assert status == 'SUCCEEDED' and calls['n'] == 3
    assert [t for t in trace if t[1].startswith('wait')] == [('Solve', 'wait 2s'), ('Solve', 'wait 4s')]


def test_a_bad_plan_is_parked_at_once_without_retries(template, worker):
    tasks, parked = worker
    handlers, calls = tasks()
    status, error, trace = run(definition(template), {'planKey': '../../etc/passwd'}, handlers, execution='exec-9')
    assert status == 'FAILED' and error['Error'] == 'SeatingFailed' and calls['n'] == 1
    assert len(parked) == 1
    body = parked[0]['MessageBody']
    assert body == {'planKey': '../../etc/passwd', 'error': 'ValueError', 'execution': 'exec-9'}
    assert parked[0]['QueueUrl'] == {'Ref': 'SeatingDeadLetters'}


def test_a_lasting_platform_fault_is_parked_after_three_retries(template, worker):
    tasks, parked = worker
    handlers, calls = tasks(always='Lambda.ServiceException')
    status, error, trace = run(definition(template), {'planKey': 'plans/w1/p1.json'}, handlers)
    assert status == 'FAILED' and calls['n'] == 4 and parked[0]['MessageBody']['error'] == 'Lambda.ServiceException'


def test_the_dead_letter_queue_is_encrypted_kept_and_watched(template):
    resources = template['Resources']
    queue = resources['SeatingDeadLetters']['Properties']
    assert queue['SqsManagedSseEnabled'] is True and queue['MessageRetentionPeriod'] == 1209600
    alarm = resources['SeatingDeadLetterAlarm']['Properties']
    assert alarm['Dimensions'][0]['Value'] == {'Fn::GetAtt': ['SeatingDeadLetters', 'QueueName']}
    policies = resources['SeatingWorkflow']['Properties']['Policies']
    assert {'SQSSendMessagePolicy': {'QueueName': {'Fn::GetAtt': ['SeatingDeadLetters', 'QueueName']}}} in policies
