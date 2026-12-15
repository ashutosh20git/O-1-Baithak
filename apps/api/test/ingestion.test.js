import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectCommand, GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createIngestionHandler, MAX_DOCUMENT_BYTES } from '@baithak/ingestion';
import { createStorage } from '@baithak/storage';

function upload(filename, content, origin = 'http://localhost:3000') {
  const form = new FormData();
  form.append('file', new File([content], filename));
  return new Request('http://localhost:4000/api/documents', { method: 'POST', headers: { origin }, body: form });
}

test('stores accepted document under an opaque S3 key', async t => {
  let uploaded;
  t.mock.method(S3Client.prototype, 'send', async command => { uploaded = command.input; });
  const handle = createIngestionHandler({ bucket: 'unit-test', allowedOrigin: 'http://localhost:3000', storage: createStorage({ region: 'us-east-1' }) });
  const response = await handle(upload('guest-list.pdf', '%PDF-1.7\nexample'));
  assert.equal(response.status, 201);
  const data = await response.json();
  assert.match(data.key, /^documents\/\d{4}\/\d{2}\/[a-f0-9-]+\.pdf$/);
  assert.equal(uploaded.Bucket, 'unit-test');
  assert.equal(uploaded.Key, data.key);
  assert.equal(uploaded.ServerSideEncryption, 'AES256');
  assert.equal(uploaded.Body.toString(), '%PDF-1.7\nexample');
  assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost:3000');
});

test('rejects unsupported files, mismatched content, oversized documents and untrusted origins', async () => {
  let calls = 0;
  const handle = createIngestionHandler({ bucket: 'unit-test', allowedOrigin: 'http://localhost:3000', storage: { uploadFile: async () => { calls++; } } });
  assert.equal((await handle(upload('notes.exe', 'hello'))).status, 415);
  assert.equal((await handle(upload('fake.pdf', 'not a pdf'))).status, 415);
  assert.equal((await handle(upload('large.pdf', Buffer.alloc(MAX_DOCUMENT_BYTES + 1)))).status, 413);
  assert.equal((await handle(upload('guest-list.pdf', '%PDF-1.7', 'https://untrusted.example'))).status, 403);
  assert.equal(calls, 0);
});

test('accepts Word and Excel container signatures', async () => {
  const handle = createIngestionHandler({ bucket: 'unit-test', allowedOrigin: 'http://localhost:3000', storage: { uploadFile: async () => {} } });
  const ole = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  for (const name of ['list.doc', 'list.xls']) assert.equal((await handle(upload(name, ole))).status, 201);
  for (const name of ['list.docx', 'list.xlsx', 'list.xlsm']) assert.equal((await handle(upload(name, zip))).status, 201);
});

test('stores and retrieves the exact bytes from local Floci S3', { skip: process.env.RUN_FLOCI_TESTS !== '1' }, async t => {
  const original = process.env;
  process.env = { ...original, AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test' };
  t.after(() => { process.env = original; });
  const s3 = new S3Client({ endpoint: 'http://127.0.0.1:4566', region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: 'test', secretAccessKey: 'test' } });
  const bucket = `baithak-test-${randomUUID()}`;
  let key;
  await s3.send(new CreateBucketCommand({ Bucket: bucket }));
  try {
    const handle = createIngestionHandler({ bucket, storage: createStorage({ endpoint: 'http://127.0.0.1:4566', region: 'us-east-1', forcePathStyle: true }), allowedOrigin: 'http://localhost:3000' });
    const content = '%PDF-1.7\nfloci-integration-test';
    const response = await handle(upload('wedding.pdf', content));
    assert.equal(response.status, 201);
    key = (await response.json()).key;
    const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    assert.equal(await object.Body.transformToString(), content);
  } finally {
    if (key) await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    await s3.send(new DeleteBucketCommand({ Bucket: bucket }));
    s3.destroy();
  }
});

test('accepts 25 MiB and signs only the specified owner key and exact length', async t => {
  assert.equal(MAX_DOCUMENT_BYTES, 25 * 1024 * 1024);
  const local = createIngestionHandler({bucket:'test',allowedOrigin:'http://localhost:3000',storage:{uploadFile:async ({bytes}) => {
    assert.equal(bytes.length,MAX_DOCUMENT_BYTES);
  }}});
  assert.equal((await local(upload('list.csv',Buffer.alloc(MAX_DOCUMENT_BYTES,65)))).status,201);
  const original = process.env;
  process.env = {...original,AWS_ACCESS_KEY_ID:'test',AWS_SECRET_ACCESS_KEY:'test',AWS_REGION:'us-east-1',
    S3_BUCKET:'test-private-bucket',ALLOWED_ORIGIN:'https://test.invalid'};
  t.after(()=>{process.env=original;});
  const { handler } = await import('../lambda.js');
  const prepare = sizeBytes => handler({
    rawPath:'/api/documents',requestContext:{http:{method:'POST'},authorizer:{jwt:{claims:{sub:'test-owner'}}}},
    headers:{'content-type':'application/json',origin:'https://test.invalid'},
    body:JSON.stringify({action:'prepare',fileName:'guest-list.csv',sizeBytes})
  });
  assert.equal((await prepare(MAX_DOCUMENT_BYTES+1)).statusCode,413);
  const response = await prepare(MAX_DOCUMENT_BYTES);
  assert.equal(response.statusCode,200);
  const {upload:post,key} = JSON.parse(response.body);
  assert.equal(post.fields.key,key.replace('documents/','documents/test-owner/'));
  const policy = JSON.parse(Buffer.from(post.fields.Policy,'base64'));
  assert(policy.conditions.some(c=>c.key===post.fields.key));
  assert.deepEqual(policy.conditions.find(Array.isArray),['content-length-range',MAX_DOCUMENT_BYTES,MAX_DOCUMENT_BYTES]);
  assert.equal(post.fields['x-amz-server-side-encryption'],'AES256');
});
