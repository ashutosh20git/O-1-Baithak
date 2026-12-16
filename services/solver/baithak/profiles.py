"""Opt-in Qloo title lookup. The profile service accepts no guest records."""
from collections import OrderedDict
import json
import os
import re
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError


CATEGORIES = {'film': 'movie', 'movie': 'movie', 'book': 'book', 'artist': 'artist',
              'show': 'tv_show', 'tv': 'tv_show', 'restaurant': 'place', 'place': 'place'}
_lock = threading.Lock()
_cache = OrderedDict()
_last_request = 0


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def _key():
    parameter = os.environ.get('QLOO_KEY_PARAMETER')
    if not parameter:
        return os.environ.get('QLOO_API_KEY')
    ssm = boto3.client('ssm', config=Config(retries={'max_attempts': 1}, connect_timeout=2, read_timeout=2))
    return ssm.get_parameter(Name=parameter, WithDecryption=True)['Parameter']['Value']


def _get(path, params, key, deadline):
    global _last_request
    request = urllib.request.Request('https://api.qloo.com/' + path + '?' + urllib.parse.urlencode(params),
                                     headers={'X-Api-Key': key, 'Accept': 'application/json'})
    for attempt in range(2):
        # Pace requests within each running worker, including local concurrent requests.
        with _lock:
            delay = max(0, _last_request + 0.25 - time.monotonic())
            if time.monotonic() + delay >= deadline:
                raise TimeoutError
            time.sleep(delay)
            _last_request = time.monotonic()
        try:
            with urllib.request.build_opener(_NoRedirect).open(request, timeout=min(4, deadline-_last_request)) as res:
                raw = res.read(1024 * 1024 + 1)
                if len(raw) > 1024 * 1024:
                    raise ValueError
                return json.loads(raw)['results']
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return []
            if attempt or (exc.code != 429 and exc.code < 500):
                raise
        except OSError:
            if attempt:
                raise
        time.sleep(0.5)


def _normalize(title):
    return ' '.join(unicodedata.normalize('NFKC', title).casefold().split())


def _tags(values):
    tags = []
    for tag in values:
        if not isinstance(tag, dict) or not isinstance(tag.get('name'), str):
            continue
        label = tag['name'].strip()
        metadata = ' '.join(str(tag.get(k, '')) for k in ('id', 'tag_id', 'subtype', 'type', 'name'))
        if (not 1 < len(label) <= 80 or re.search(
                r'price|location|geo(?:graphy)?\b|postal|zip[_ ]?code|city|country|region|address|latitude|longitude|[$€£₹]',
                metadata, re.I)):
            continue
        tags.append(label)
    return list(dict.fromkeys(tags))[:12]


def _match(title, category, key, deadline):
    cache_key = (_normalize(title), category)
    with _lock:
        if cache_key in _cache:
            expires, value = _cache[cache_key]
            if expires > time.monotonic():
                return value
    params = {'query': title, 'take': 8}
    if category:
        params['types'] = 'urn:entity:' + category
    results = _get('search', params, key, deadline)
    matches = []
    for row in results if isinstance(results, list) else results.get('entities', []):
        if _normalize(row.get('name', '')) != cache_key[0]:
            continue
        types = [t.removeprefix('urn:entity:') for t in row.get('types', [])]
        kind = next((t for t in types if t in CATEGORIES.values()), None)
        if not kind or (category and category not in types):
            continue
        matches.append((row, category or kind))
    value = None
    if len(matches) == 1:
        row, kind = matches[0]
        tags = _tags(row.get('tags') or [])
        entity = row.get('entity_id')
        if not tags and isinstance(entity, str) and re.fullmatch('[a-fA-F0-9-]{36}', entity):
            insight = _get('v2/insights', {'filter.type': 'urn:tag', 'signal.interests.entities': entity,
                                           'take': 12}, key, deadline)
            tags = _tags(insight.get('tags', [])) if isinstance(insight, dict) else []
        value = dict(title=row['name'], category=kind, tags=tags)
    with _lock:
        _cache[cache_key] = (time.monotonic() + 3600, value)
        if len(_cache) > 512:
            _cache.popitem(last=False)
    return value


def profile(body):
    if not isinstance(body, dict) or body.get('consent') is not True:
        return 400, {'error': 'Confirm sharing only favourite titles with Qloo.'}
    favorites = body.get('favorites')
    if set(body) != {'consent', 'favorites'} or not isinstance(favorites, list) or not 2 <= len(favorites) <= 4:
        return 400, {'error': 'Supply only two to four favourite titles.'}
    items = []
    for name in favorites:
        if not isinstance(name, str) or len(name) > 150 or re.search(r'[\x00-\x1f@]|https?://', name, re.I):
            return 400, {'error': 'Use a title up to 150 characters without links or contact details.'}
        hint, sep, rest = name.partition(':')
        category = CATEGORIES.get(hint.strip().casefold()) if sep else None
        title = (rest if category else name).strip()
        if not title or not any(c.isalnum() for c in title):
            return 400, {'error': 'Enter a title for each favourite.'}
        items.append((name, title, category))
    matches, unmatched, interests = [], [], []
    deadline = time.monotonic() + 20
    try:
        key = _key()
        if not key:
            return 503, {'error': 'Qloo is not configured. You can enter interest tags manually.'}
        for name, title, category in items:
            match = _match(title, category, key, deadline)
            if not match:
                unmatched.append(name)
                continue
            matches.append(dict(input=name, **match))
            interests.extend([match['title'], *match['tags']])
    except (ValueError, TypeError, AttributeError, KeyError, OSError, BotoCoreError, ClientError):
        return 503, {'error': 'Qloo is unavailable. Retry later or use manual interest tags.'}
    return 200, dict(interests=list(dict.fromkeys(interests)), matches=matches, unmatched=unmatched,
                     needsReview=len(unmatched) * 3 >= len(items))
