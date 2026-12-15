import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';

import { MAX_DOCUMENT_BYTES, MAX_DOCUMENT_MIB } from '@baithak/config/limits';
export { MAX_DOCUMENT_BYTES };
const limitMessage = `The document limit is ${MAX_DOCUMENT_MIB} MiB.`;
export const MAX_REQUEST_BYTES = MAX_DOCUMENT_BYTES + 128 * 1024;

const formats = {
  '.pdf': { mime: 'application/pdf', signature: 'pdf' },
  '.doc': { mime: 'application/msword', signature: 'ole' },
  '.docx': { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', signature: 'zip' },
  '.xls': { mime: 'application/vnd.ms-excel', signature: 'ole' },
  '.xlsx': { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', signature: 'zip' },
  '.xlsm': { mime: 'application/vnd.ms-excel.sheet.macroEnabled.12', signature: 'zip' },
  '.csv': { mime: 'text/csv; charset=utf-8', signature: 'text' },
  '.tsv': { mime: 'text/tab-separated-values; charset=utf-8', signature: 'text' },
  '.txt': { mime: 'text/plain; charset=utf-8', signature: 'text' },
  '.json': { mime: 'application/json', signature: 'text' }
};

const error = (status, message) => Response.json({ error: message }, { status });
function matchesSignature(bytes, kind) {
  if (kind === 'text') {
    try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return !bytes.includes(0); } catch { return false; }
  }
  if (kind === 'pdf') return bytes.subarray(0, 5).equals(Buffer.from('%PDF-'));
  if (kind === 'ole') return bytes.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  return bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
}

function objectKey(extension) {
  const now = new Date();
  return `documents/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}${extension}`;
}

export function createIngestionHandler({ storage, bucket, allowedOrigin }) {
  if (!bucket) throw new Error('S3_BUCKET is required');
  return async function handle(request) {
    const origin = request.headers.get('origin');
    if (origin && origin !== allowedOrigin) return error(403, 'Origin not allowed');
    const cors = origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin' } : { 'Vary': 'Origin' };
    const withCors = response => {
      for (const [key, value] of Object.entries(cors)) response.headers.set(key, value);
      return response;
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST') return withCors(error(405, 'Use POST with a multipart form containing one file field.'));
    // Only the hosted, authenticated adapter exposes direct uploads.
    if (storage.prepareUpload && request.headers.get('content-type')?.split(';')[0] === 'application/json') {
      const data = await request.json().catch(() => null);
      if (data?.action !== 'prepare' || typeof data.fileName !== 'string' || !Number.isSafeInteger(data.sizeBytes) || data.sizeBytes < 1)
        return withCors(error(400, 'Provide the name and size of a nonempty guest list.'));
      if (data.sizeBytes > MAX_DOCUMENT_BYTES) return withCors(error(413, limitMessage));
      const extension = extname(data.fileName).toLowerCase();
      const format = formats[extension];
      if (!format || format.signature === 'ole') return withCors(error(415, 'Unsupported guest list format.'));
      const key = objectKey(extension);
      const upload = await storage.prepareUpload({ bucket, key, sizeBytes: data.sizeBytes, contentType: format.mime });
      return withCors(Response.json({ key, upload }, { headers: { 'Cache-Control': 'no-store' } }));
    }
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('multipart/form-data;')) return withCors(error(415, 'Expected multipart/form-data.'));
    const declaredLength = Number(request.headers.get('content-length'));
    if (declaredLength > MAX_REQUEST_BYTES) return withCors(error(413, limitMessage));
    let form;
    try { form = await request.formData(); }
    catch { return withCors(error(400, 'The multipart form could not be read.')); }
    const fields = [...form.entries()];
    if (fields.length !== 1 || fields[0][0] !== 'file' || !(fields[0][1] instanceof File)) return withCors(error(400, 'Send exactly one file in the file field.'));
    const file = fields[0][1];
    if (!file.size) return withCors(error(400, 'The document is empty.'));
    if (file.size > MAX_DOCUMENT_BYTES) return withCors(error(413, limitMessage));
    const extension = extname(file.name).toLowerCase();
    const format = formats[extension];
    if (!format) return withCors(error(415, 'Supported formats: PDF, DOC, DOCX, XLS, XLSX, XLSM, CSV, TSV, TXT and JSON.'));
    const bytes = Buffer.from(await file.arrayBuffer());
    if (!matchesSignature(bytes, format.signature)) return withCors(error(415, 'The document contents do not match the selected file format.'));
    const key = objectKey(extension);
    try {
      await storage.uploadFile({ bucket, key, bytes, contentType: format.mime });
    } catch (cause) {
      console.error('Document storage failed', { name: cause?.name });
      return withCors(error(502, 'Could not store the document.'));
    }
    return withCors(Response.json({ key, fileName: file.name, contentType: format.mime, sizeBytes: file.size, status: 'stored' }, { status: 201 }));
  };
}
