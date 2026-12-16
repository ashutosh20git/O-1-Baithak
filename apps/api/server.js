import { createServer } from 'node:http';
import { createIngestionHandler, MAX_REQUEST_BYTES } from '@baithak/ingestion';
import { loadConfig } from '@baithak/config';
import { createStorage } from '@baithak/storage';
import { createPortalHandler, MAX_PORTAL_BYTES } from './portal.js';

const config = loadConfig();
const handle = createIngestionHandler({ storage: { uploadFile: createStorage(config).uploadFile }, ...config });
const portal = await createPortalHandler({ dir: process.env.PORTAL_DIR || new URL('./data/portal/', import.meta.url).pathname });
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${config.port}`);
    const isPortal = url.pathname.startsWith('/api/portal/');
    if (url.pathname !== '/api/documents' && !isPortal) { res.writeHead(404).end(); return; }
    const limit = isPortal ? MAX_PORTAL_BYTES : MAX_REQUEST_BYTES;
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) { res.writeHead(413, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Request is too large.' })); return; }
      chunks.push(chunk);
    }
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks);
    const request = new Request(url, { method: req.method, headers: req.headers, body });
    const response = await (isPortal ? portal : handle)(request);
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Internal server error.' }));
  }
}).listen(config.port, '127.0.0.1', () => console.log(`Document API listening at http://127.0.0.1:${config.port}`));
