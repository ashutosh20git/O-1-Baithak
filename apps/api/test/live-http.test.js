import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DeleteObjectCommand, GetObjectCommand, S3Client } from '@aws-sdk/client-s3';

test('the running HTTP endpoint accepts a multipart upload and saves it to Floci', { skip: process.env.RUN_LIVE_HTTP !== '1' }, async () => {
  const s3 = new S3Client({ endpoint: 'http://127.0.0.1:4566', region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: 'test', secretAccessKey: 'test' } });
  const form = new FormData();
  form.append('file', new File(['%PDF-1.7\nhttp-integration'], 'http-test.pdf', { type: 'application/pdf' }));
  const response = await fetch('http://127.0.0.1:4000/api/documents', { method: 'POST', body: form, headers: { origin: 'http://localhost:3000' } });
  assert.equal(response.status, 201);
  const { key } = await response.json();
  assert.match(key, /^documents\/\d{4}\/\d{2}\/[a-f0-9-]+\.pdf$/);
  try {
    const object = await s3.send(new GetObjectCommand({ Bucket: 'baithak-documents-local', Key: key }));
    assert.equal(await object.Body.transformToString(), '%PDF-1.7\nhttp-integration');
  } finally {
    await s3.send(new DeleteObjectCommand({ Bucket: 'baithak-documents-local', Key: key }));
    s3.destroy();
  }
});

test('API Gateway base64 multipart event stores a document in Floci', { skip: process.env.RUN_LIVE_HTTP !== '1' }, async () => {
  Object.assign(process.env, { S3_BUCKET: 'baithak-documents-local', S3_ENDPOINT: 'http://127.0.0.1:4566', S3_FORCE_PATH_STYLE: 'true', AWS_REGION: 'us-east-1', AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test', ALLOWED_ORIGIN: 'http://localhost:3000' });
  const { handler } = await import('../lambda.js');
  const form = new FormData();
  form.append('file', new File(['%PDF-1.7\nlambda-integration'], 'lambda-test.pdf'));
  const request = new Request('http://localhost/api/documents', { method: 'POST', body: form });
  const event = { version: '2.0', rawPath: '/api/documents', requestContext: { http: { method: 'POST' } }, headers: { 'content-type': request.headers.get('content-type'), origin: 'http://localhost:3000' }, body: Buffer.from(await request.arrayBuffer()).toString('base64'), isBase64Encoded: true };
  assert.equal((await handler(event)).statusCode, 401);
  event.requestContext.authorizer = { jwt: { claims: { sub: 'synthetic-owner' } } };
  const response = await handler(event);
  assert.equal(response.statusCode, 201, response.body);
  const { key } = JSON.parse(response.body);
  assert.match(key, /^documents\/\d{4}\/\d{2}\/[a-f0-9-]+\.pdf$/);
  const s3 = new S3Client({ endpoint: 'http://127.0.0.1:4566', region: 'us-east-1', forcePathStyle: true, credentials: { accessKeyId: 'test', secretAccessKey: 'test' } });
  try {
    const object = await s3.send(new GetObjectCommand({ Bucket: 'baithak-documents-local', Key: key.replace('documents/', 'documents/synthetic-owner/') }));
    assert.equal(await object.Body.transformToString(), '%PDF-1.7\nlambda-integration');
  } finally {
    await s3.send(new DeleteObjectCommand({ Bucket: 'baithak-documents-local', Key: key.replace('documents/', 'documents/synthetic-owner/') }));
    s3.destroy();
  }
});
