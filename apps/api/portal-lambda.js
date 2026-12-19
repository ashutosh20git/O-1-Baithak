import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { gzipSync, gunzipSync } from 'node:zlib';
import { createPortalHandler } from './portal.js';

const client = new S3Client({});
const fail = (statusCode, error) => ({ statusCode, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify({ error }) });

export async function handler(event) {
  const path = event.rawPath;
  const method = event.requestContext.http.method;
  const match = /^\/api\/portal\/(guest|staff|weddings|photo)\/([A-Za-z0-9_-]{8,64})(?:\/[a-z0-9.-]+)?$/.exec(path);
  if (!match) return fail(404, 'Invalid link.');
  const [, kind, id] = match;
  if (kind === 'weddings' && !event.requestContext.authorizer?.jwt?.claims?.sub) return fail(401, 'Sign in to publish.');
  const key = ['guest', 'staff'].includes(kind) ? event.queryStringParameters?.w : id;
  if (!key || !/^[A-Za-z0-9_-]{8,64}$/.test(key)) return fail(404, 'Invalid link.');
  const Bucket = process.env.S3_BUCKET;
  const prefix = 'portal/' + key + '/';
  const get = file => client.send(new GetObjectCommand({ Bucket, Key: prefix + file }));
  const put = (file, Body, condition) => client.send(new PutObjectCommand({ Bucket, Key: prefix + file, Body, ...condition }));
  const body = method === 'GET' ? undefined : Buffer.from(event.body || '', event.isBase64Encoded ? 'base64' : 'utf8');
  // A wedding's snapshot, sequence and inbox form a single conditional update.
  // Rebuild from the winning version if another guest replied during this request.
  for (let attempt = 0; attempt < 5; attempt++) {
    let etag, conflict = false;
    const store = {
      async load() {
        if (kind === 'photo') return;
        try {
          const object = await get('record.gz');
          etag = object.ETag;
          return JSON.parse(gunzipSync(await object.Body.transformToByteArray()).toString());
        } catch (error) {
          // A missing object can return 403 with no ListBucket grant. Creation still requires If-None-Match.
          if (![403, 404].includes(error.$metadata?.httpStatusCode)) throw error;
        }
      },
      async save(record) {
        if (record.key !== key) throw new Error('Invalid key');
        try {
          await put('record.gz', gzipSync(JSON.stringify(record)), etag ? { IfMatch: etag } : { IfNoneMatch: '*' });
        } catch (error) {
          conflict = [409, 412].includes(error.$metadata?.httpStatusCode);
          throw error;
        }
      },
      putPhoto: (file, bytes) => put('photos/' + file, bytes, { IfNoneMatch: '*' }),
      getPhoto: async file => Buffer.from(await (await get('photos/' + file)).Body.transformToByteArray())
    };
    const handle = await createPortalHandler({ store });
    const response = await handle(new Request('https://portal.internal' + path + '?' + (event.rawQueryString || ''), {
      method, headers: event.headers, body
    }));
    if (conflict) continue;
    const binary = response.headers.get('content-type')?.startsWith('image/');
    return { statusCode: response.status, headers: Object.fromEntries(response.headers), isBase64Encoded: !!binary,
      body: binary ? Buffer.from(await response.arrayBuffer()).toString('base64') : await response.text() };
  }
  return fail(409, 'Several guests replied at once. Please try again.');
}
