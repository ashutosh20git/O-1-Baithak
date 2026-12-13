import { createServer } from 'node:http';
import { createIngestionHandler, MAX_REQUEST_BYTES } from '@baithak/ingestion';
import { loadConfig } from '@baithak/config';
import { createStorage } from '@baithak/storage';

const config = loadConfig();
const handle = createIngestionHandler({ storage: createStorage(config), ...config });
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${config.port}`);
    if (url.pathname !== '/api/documents') { res.writeHead(404).end(); return; }
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_REQUEST_BYTES) { res.writeHead(413, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Request is too large; the document limit is 4 MiB.' })); return; }
      chunks.push(chunk);
    }
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks);
    const request = new Request(url, { method: req.method, headers: req.headers, body });
    const response = await handle(request);
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Internal server error.' }));
  }
}).listen(config.port, '127.0.0.1', () => console.log(`Document API listening at http://127.0.0.1:${config.port}`));
