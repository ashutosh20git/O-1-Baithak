import { test } from 'node:test';
import assert from 'node:assert/strict';
import { S3Client } from '@aws-sdk/client-s3';
import { handler } from '../portal-lambda.js';

test('hosted portal authenticates publication, isolates weddings and retries concurrent updates', async t => {
  const records = new Map();
  t.mock.method(S3Client.prototype, 'send', async ({ input: { Key, Body, IfMatch, IfNoneMatch } }) => {
    const current = records.get(Key);
    if (!Body) {
      if (!current) throw { $metadata: { httpStatusCode: 403 } };
      return { ETag: current.version, Body: { transformToByteArray: async () => current.bytes } };
    }
    if (IfNoneMatch === '*' ? current : IfMatch !== current?.version) throw { $metadata: { httpStatusCode: 412 } };
    records.set(Key, { version: (current?.version || 0) + 1, bytes: Body });
  });
  const invoke = (path, method = 'GET', data, signedIn = false, key = 'wedding1') => handler({
    rawPath: '/api/portal/' + path, queryStringParameters: { w: key },
    requestContext: { http: { method }, authorizer: signedIn ? { jwt: { claims: { sub: 'planner' } } } : undefined },
    headers: { 'x-portal-secret': '0123456789abcdef' }, body: JSON.stringify(data)
  });
  const snapshot = { wedding: { name: 'Test' }, functions: [{ id: 'a' }],
    guests: [{ token: 'guest123', id: 'g', functions: { a: {} } }], staff: { token: 'staff123' } };
  assert.equal((await invoke('weddings/wedding1', 'PUT', snapshot)).statusCode, 401);
  assert.equal((await invoke('weddings/wedding1', 'PUT', snapshot, true)).statusCode, 200);
  assert.equal((await invoke('guest/guest123', 'GET', undefined, false, 'wedding2')).statusCode, 404);
  assert.equal((await invoke('guest/guest123')).statusCode, 200);
  assert.equal((await invoke('staff/staff123')).statusCode, 200);
  const replies = await Promise.all(['one', 'two'].map(text => invoke('guest/guest123/request', 'POST', { text })));
  assert.deepEqual(replies.map(r => r.statusCode), [200, 200]);
  const inbox = await invoke('weddings/wedding1/inbox', 'GET', undefined, true);
  assert.deepEqual(JSON.parse(inbox.body).events.map(e => e.text).sort(), ['one', 'two']);
});
