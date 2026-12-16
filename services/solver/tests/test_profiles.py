import io
import json
from pathlib import Path
import sys
from unittest.mock import Mock
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlparse

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import lambda_handler
import service
from baithak import ingestion, profiles


@pytest.fixture
def qloo(monkeypatch):
    profiles._cache.clear()
    monkeypatch.delenv('QLOO_KEY_PARAMETER', raising=False)
    monkeypatch.setenv('QLOO_API_KEY', 'test-key')
    monkeypatch.setattr(profiles.time, 'sleep', lambda delay: None)
    opener = Mock()
    monkeypatch.setattr(profiles.urllib.request, 'build_opener', lambda *_: opener)
    return opener.open


def response(results):
    return io.BytesIO(json.dumps({'results': results}).encode())


@pytest.mark.parametrize('body', [
    {'favorites': ['A', 'B']},
    {'favorites': ['A', 'B'], 'consent': False},
    {'favorites': ['A', 'B'], 'consent': True, 'guest': 'Private'},
    {'favorites': ['A'], 'consent': True},
    {'favorites': ['A', 'B', 'C', 'D', 'E'], 'consent': True},
    {'favorites': ['A', 'https://invalid.test'], 'consent': True},
])
def test_no_lookup_without_opt_in_and_title_only_input(qloo, body):
    assert service.dispatch('/api/profiles', body)[0] == 400
    qloo.assert_not_called()


def test_qloo_match_category_tags_retry_and_cache(qloo, monkeypatch):
    monkeypatch.setenv('QLOO_KEY_PARAMETER', '/baithak/qloo')
    ssm = Mock()
    monkeypatch.setattr(profiles.boto3, 'client', lambda *a, **kw: ssm)
    ssm.get_parameter.return_value = {'Parameter': {'Value': 'ssm-key'}}
    qloo.side_effect = [
        HTTPError('https://api.qloo.com/', 429, 'slow down', {}, None),
        response([{'name': 'Dangal', 'types': ['urn:entity:movie'], 'tags': [
            {'name': 'Sport'}, {'name': 'High', 'tag_id': 'urn:tag:price:high'},
            {'name': 'Mumbai', 'type': 'location'}]}]),
        response([{'name': 'Jane Eyre', 'types': ['urn:entity:book'], 'entity_id': 'a'*36}]),
        response({'tags': [{'name': 'Classic'}]}),
        response([{'name': 'Something Else', 'types': ['urn:entity:movie']}])]
    body = {'favorites': ['Film: Dangal', 'Book: Jane Eyre', 'Unknown'], 'consent': True}
    code, result = service.dispatch('/api/profiles', body)
    assert code == 200
    assert result['interests'] == ['Dangal', 'Sport', 'Jane Eyre', 'Classic']
    assert result['unmatched'] == ['Unknown'] and result['needsReview']
    ssm.get_parameter.assert_called_once_with(Name='/baithak/qloo', WithDecryption=True)
    req = qloo.call_args_list[0].args[0]
    assert req.get_header('X-api-key') == 'ssm-key'
    assert parse_qs(urlparse(req.full_url).query) == {
        'query': ['Dangal'], 'types': ['urn:entity:movie'], 'take': ['8']}
    assert service.dispatch('/api/profiles', body)[1] == result
    assert qloo.call_count == 5


def test_ambiguous_titles_and_unavailable_key(qloo, monkeypatch):
    item = {'name': 'Dune', 'types': ['urn:entity:movie']}
    qloo.side_effect = [response([item, item]), response([])]
    body = {'favorites': ['Dune', 'Unknown'], 'consent': True}
    assert service.dispatch('/api/profiles', body)[1]['unmatched'] == body['favorites']
    monkeypatch.delenv('QLOO_API_KEY')
    assert service.dispatch('/api/profiles', body)[0] == 503
    assert lambda_handler.handler(dict(rawPath='/api/profiles', body=json.dumps(body)), None)['statusCode'] == 401


def test_replacements_route():
    plan = dict(guests=[dict(id='a', rsvp='confirmed'), dict(id='b', rsvp='declined')],
                tables=[dict(id='t', chairs=[dict(id='c')])])
    code, result = service.dispatch('/api/replacements', dict(plan=plan, chairId='c', candidateIds=['a', 'b']))
    assert code == 200 and result['options'][0]['assignments'] == {'a': 'c'}
    assert result['unavailable'][0]['guestId'] == 'b'


def test_import_metadata_and_unresolved_rows():
    data = (b'Name,Guest Type,Wedding Role,Interests,Favourites,Priority,Highchair,Attendance,RSVP\n'
            b'Asha,child,niece,sport|music,Book: Jane Eyre;Film: Dangal,4,yes,absent,confirmed\n'
            b'Ari,adult,,,,-,no,present,confirmed\n')
    result = ingestion.extract(data, 'guests.csv')
    assert result['unresolved'][0]['row'] == 3
    guest, = result['guests']
    assert guest['role'] == 'niece' and guest['type'] == 'child'
    assert guest['highchair'] and guest['priority'] == 4 and guest['attendance'] == 'absent'
    assert guest['favorites'] == ['Book: Jane Eyre', 'Film: Dangal'] and guest['interests'] == ['sport', 'music']
    objects = [dict(name='A', favorites=['Title, Part II', 'Film: Test'], attendance='cancelled',
                    plannerNotes='Private', warmPreferred=True)]
    person, = ingestion.extract(json.dumps(objects).encode(), 'guests.json')['guests']
    assert person['favorites'] == objects[0]['favorites'] and person['notes'] == 'Private'
    assert person['warmPreferred'] and person['rsvp'] == 'declined'
