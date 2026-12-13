import { createIngestionHandler, MAX_REQUEST_BYTES } from '@baithak/ingestion';
import { loadConfig } from '@baithak/config';
import { createStorage } from '@baithak/storage';

let handle;
export async function handler(event) {
  if (!handle) {
    const config = loadConfig();
    handle = createIngestionHandler({ storage: createStorage(config), ...config });
  }
  const method = event.requestContext?.http?.method || event.httpMethod || 'GET';
  const path = event.rawPath || event.path || '/';
  if (path !== '/api/documents') return { statusCode: 404, body: '' };
  const bytes = event.body ? Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8') : Buffer.alloc(0);
  if (bytes.length > MAX_REQUEST_BYTES) return { statusCode: 413, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error: 'Request is too large; the document limit is 4 MiB.' }) };
  const request = new Request(`http://lambda.internal${path}`, { method, headers: event.headers, body: ['GET', 'HEAD'].includes(method) ? undefined : bytes });
  const response = await handle(request);
  return { statusCode: response.status, headers: Object.fromEntries(response.headers.entries()), body: await response.text(), isBase64Encoded: false };
}
