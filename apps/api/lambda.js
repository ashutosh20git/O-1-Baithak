import { createIngestionHandler, MAX_REQUEST_BYTES } from '@baithak/ingestion';
import { loadConfig } from '@baithak/config';
import { createStorage } from '@baithak/storage';

export async function handler(event) {
  const owner = event.requestContext?.authorizer?.jwt?.claims?.sub;
  if (!owner) return { statusCode: 401, body: '' };
  const config = loadConfig();
  const storage = createStorage(config);
  const owned = file => ({ ...file, key: file.key.replace('documents/', `documents/${owner}/`) });
  const handle = createIngestionHandler({ ...config, storage: {
    uploadFile: file => storage.uploadFile(owned(file)),
    prepareUpload: file => storage.prepareUpload(owned(file)),
  } });
  const method = event.requestContext?.http?.method || event.httpMethod || 'GET';
  const path = event.rawPath || event.path || '/';
  if (path !== '/api/documents') return { statusCode: 404, body: '' };
  const bytes = event.body ? Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8') : Buffer.alloc(0);
  if (bytes.length > MAX_REQUEST_BYTES) return { statusCode: 413, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error: 'Request is too large. Use direct upload.' }) };
  const request = new Request(`http://lambda.internal${path}`, { method, headers: event.headers, body: ['GET', 'HEAD'].includes(method) ? undefined : bytes });
  const response = await handle(request);
  return { statusCode: response.status, headers: Object.fromEntries(response.headers.entries()), body: await response.text(), isBase64Encoded: false };
}
