// Builds the SYNTHETIC guest-list documents from roster.mjs. Run: node qa/fixtures/build.mjs
// PDFs are printed by real Chrome so their text layout resembles files guests' families send.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync, crc32 } from 'node:zlib';
import { buildRoster, counts, row, COLUMNS } from './roster.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'documents');
mkdirSync(out, { recursive: true });
const roster = buildRoster();
writeFileSync(join(here, 'expected-roster.json'), JSON.stringify({ ...roster, counts: counts(roster) }, null, 1) + '\n');
const rows = roster.guests.map(row);
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---------- text formats ----------
const csvCell = v => /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
writeFileSync(join(out, 'guest-list.csv'), [COLUMNS, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
writeFileSync(join(out, 'guest-list.tsv'), [COLUMNS, ...rows].map(r => r.join('\t')).join('\n') + '\n');
writeFileSync(join(out, 'guest-list.json'), JSON.stringify(rows.map(r => Object.fromEntries(COLUMNS.map((c, i) => [c, r[i]]))), null, 1));
writeFileSync(join(out, 'pasted-names.txt'), roster.guests.map(g => g.name).join('\n') + '\n');

// ---------- zip (XLSX, DOCX) ----------
function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text), packed = deflateRawSync(data), nameBytes = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(8, 8);
    head.writeUInt32LE(crc32(data), 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nameBytes.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(crc32(data), 16); entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28); entry.writeUInt32LE(offset, 42);
    parts.push(head, nameBytes, packed);
    central.push(entry, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const size = central.reduce((a, b) => a + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

// XLSX: an instructions sheet first (no name column), then one sheet per side, with shared and inline strings.
function xlsx() {
  const shared = [...new Set(COLUMNS)];
  const ref = (r, c) => String.fromCharCode(65 + c) + (r + 1);
  const sheet = table => `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>` +
    table.map((cells, r) => `<row r="${r + 1}">` + cells.map((v, c) => v === '' ? '' : shared.includes(v) && r === 0
      ? `<c r="${ref(r, c)}" t="s"><v>${shared.indexOf(v)}</v></c>`
      : `<c r="${ref(r, c)}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`).join('') + '</row>').join('') + '</sheetData></worksheet>';
  const names = ['Read me', 'Bride side', 'Groom side'];
  const tables = [[['Fill one row per guest. Do not change the headings.']],
    [COLUMNS, ...rows.filter(r => r[3] === 'Bride')], [COLUMNS, ...rows.filter(r => r[3] === 'Groom')]];
  const files = {
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    // The sheet files are numbered out of order on purpose: the workbook order is what counts.
    'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      names.map((n, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${[3, 1, 2][i]}.xml"/>`).join('') +
      '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + shared.map(s => `<si><t>${esc(s)}</t></si>`).join('') + '</sst>',
  };
  tables.forEach((t, i) => { files[`xl/worksheets/sheet${[3, 1, 2][i]}.xml`] = sheet(t); });
  return zip(files);
}
writeFileSync(join(out, 'guest-list.xlsx'), xlsx());

// DOCX: a heading paragraph, then the guest table.
function docx() {
  const p = t => `<w:p><w:r><w:t xml:space="preserve">${esc(t)}</w:t></w:r></w:p>`;
  const tr = cells => '<w:tr>' + cells.map(c => `<w:tc>${p(c)}</w:tc>`).join('') + '</w:tr>';
  return zip({
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      p('Sharma–Deshpande wedding guest list') + p('Synthetic test data') + '<w:tbl>' + [COLUMNS, ...rows].map(tr).join('') + '</w:tbl>' + p('End of list') + '</w:body></w:document>',
  });
}
writeFileSync(join(out, 'guest-list.docx'), docx());

// ---------- OLE compound file (XLS, DOC) ----------
// Streams under 4 KiB go in the mini stream, as the format requires; larger ones in regular sectors.
function compound(streams) {
  const SECTOR = 512, MINI = 64, END = 0xFFFFFFFE, FREE = 0xFFFFFFFF, FATSECT = 0xFFFFFFFD;
  const pad = (data, size) => { const out = Buffer.alloc(Math.ceil(Math.max(data.length, 1) / size) * size); data.copy(out); return out; };
  const entries = Object.entries(streams).map(([name, data]) => ({ name, data, size: data.length, mini: data.length < 4096 }));
  const minifat = [], miniParts = [];
  let miniNext = 0;
  for (const e of entries.filter(e => e.mini)) {
    const padded = pad(e.data, MINI), count = padded.length / MINI;
    e.start = miniNext;
    for (let i = 0; i < count; i++) minifat.push(i === count - 1 ? END : miniNext + i + 1);
    miniNext += count; miniParts.push(padded);
  }
  const miniStream = Buffer.concat(miniParts);
  const blobs = [];
  const fat = [];
  const place = data => {
    const padded = pad(data, SECTOR), count = padded.length / SECTOR, start = fat.length;
    for (let i = 0; i < count; i++) fat.push(i === count - 1 ? END : start + i + 1);
    blobs.push(padded);
    return start;
  };
  for (const e of entries.filter(e => !e.mini)) e.start = place(e.data);
  const rootStart = miniStream.length ? place(miniStream) : END;
  const minifatBytes = Buffer.alloc(minifat.length * 4);
  minifat.forEach((v, i) => minifatBytes.writeUInt32LE(v >>> 0, i * 4));
  const minifatStart = minifat.length ? place(minifatBytes) : END;
  const minifatCount = minifat.length ? Math.ceil(minifatBytes.length / SECTOR) : 0;
  const dir = Buffer.alloc(512, 0);
  const entry = (i, name, type, start, size, child, right) => {
    const o = i * 128, n = Buffer.from(name + '\0', 'utf16le');
    n.copy(dir, o); dir.writeUInt16LE(n.length, o + 64); dir[o + 66] = type; dir[o + 67] = 1;
    dir.writeUInt32LE(FREE, o + 68); dir.writeUInt32LE(right, o + 72); dir.writeUInt32LE(child, o + 76);
    dir.writeUInt32LE(start >>> 0, o + 116); dir.writeUInt32LE(size, o + 120);
  };
  entry(0, 'Root Entry', 5, rootStart, miniStream.length, 1, FREE);
  entries.forEach((e, i) => entry(i + 1, e.name, 2, e.start, e.size, FREE, i + 1 < entries.length ? i + 2 : FREE));
  const dirStart = place(dir);
  const fatCount = Math.ceil((fat.length + 4) / 128);
  const fatStart = fat.length;
  for (let i = 0; i < fatCount; i++) fat.push(FATSECT);
  while (fat.length % 128) fat.push(FREE);
  const header = Buffer.alloc(512, 0);
  Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(header, 0);
  header.writeUInt16LE(0x3E, 24); header.writeUInt16LE(3, 26); header.writeUInt16LE(0xFFFE, 28);
  header.writeUInt16LE(9, 30); header.writeUInt16LE(6, 32);
  header.writeUInt32LE(fatCount, 44); header.writeUInt32LE(dirStart, 48); header.writeUInt32LE(4096, 56);
  header.writeUInt32LE(minifatStart >>> 0, 60); header.writeUInt32LE(minifatCount, 64); header.writeUInt32LE(END, 68); header.writeUInt32LE(0, 72);
  for (let i = 0; i < 109; i++) header.writeUInt32LE(i < fatCount ? fatStart + i : FREE, 76 + i * 4);
  const fatBytes = Buffer.alloc(fat.length * 4);
  fat.forEach((v, i) => fatBytes.writeUInt32LE(v >>> 0, i * 4));
  return Buffer.concat([header, ...blobs, fatBytes]);
}

// BIFF8 workbook: a shared-string header row and LABEL records for the guests; two guest sheets.
function xls() {
  const rec = (type, body) => { const h = Buffer.alloc(4); h.writeUInt16LE(type, 0); h.writeUInt16LE(body.length, 2); return Buffer.concat([h, body]); };
  const u16 = v => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
  const ustr = (s, wide16 = true) => {
    const chars = Buffer.from(s, 'utf16le');
    return Buffer.concat([wide16 ? u16(s.length) : Buffer.from([s.length]), Buffer.from([1]), chars]);
  };
  const bof = kind => rec(0x0809, Buffer.from([0x00, 0x06, kind, 0x00, 0xBB, 0x0D, 0xCC, 0x07, 0, 0, 0, 0, 0x06, 0x03, 0, 0]));
  const eof = rec(0x000A, Buffer.alloc(0));
  const sst = Buffer.concat([Buffer.from([COLUMNS.length, 0, 0, 0, COLUMNS.length, 0, 0, 0]), ...COLUMNS.map(c => ustr(c))]);
  const sheet = list => {
    const cells = [];
    COLUMNS.forEach((c, i) => { const b = Buffer.alloc(10); b.writeUInt16LE(0, 0); b.writeUInt16LE(i, 2); b.writeUInt16LE(15, 4); b.writeUInt32LE(i, 6); cells.push(rec(0x00FD, b)); });
    list.forEach((r, y) => r.forEach((v, x) => { if (v !== '') cells.push(rec(0x0204, Buffer.concat([u16(y + 1), u16(x), u16(15), ustr(v)]))); }));
    return Buffer.concat([bof(0x10), ...cells, eof]);
  };
  const sheets = [sheet(rows.filter(r => r[3] === 'Bride')), sheet(rows.filter(r => r[3] === 'Groom'))];
  const names = ['Bride side', 'Groom side'];
  const bound = (offset, name) => rec(0x0085, Buffer.concat([Buffer.from([offset & 255, (offset >> 8) & 255, (offset >> 16) & 255, offset >>> 24, 0, 0]), ustr(name, false)]));
  const globalsLength = bof(0x05).length + names.reduce((a, n) => a + bound(0, n).length, 0) + rec(0x00FC, sst).length + eof.length;
  let offset = globalsLength;
  const bounds = names.map((n, i) => { const b = bound(offset, n); offset += sheets[i].length; return b; });
  return compound({ Workbook: Buffer.concat([bof(0x05), ...bounds, rec(0x00FC, sst), eof, ...sheets]) });
}
writeFileSync(join(out, 'guest-list.xls'), xls());

// Word 97 binary: one 8-bit text piece. Table cells end with \x07 and each row with an extra \x07.
function doc() {
  const text = 'Sharma-Deshpande wedding guest list\r' + [COLUMNS, ...rows].map(r => r.map(c => c.replace(/[^\x20-\x7e]/g, '-')).join('\x07') + '\x07\x07').join('') + 'End of list\r';
  const body = Buffer.from(text, 'latin1');
  const word = Buffer.alloc(1024 + body.length);
  word.writeUInt16LE(0xA5EC, 0); word.writeUInt16LE(0xC1, 2); word.writeUInt16LE(0x0200, 10);
  word.writeUInt16LE(14, 32); word.writeUInt16LE(22, 62); word.writeUInt16LE(93, 152);
  word.writeUInt32LE(1024 + body.length, 64 + 4); // ccpText's neighbour fields are unused by the reader
  word.writeUInt32LE(body.length, 64 + 12);
  body.copy(word, 1024);
  const pcd = Buffer.alloc(8); pcd.writeUInt32LE(((1024 * 2) | 0x40000000) >>> 0, 2);
  const plc = Buffer.alloc(8); plc.writeUInt32LE(0, 0); plc.writeUInt32LE(body.length, 4);
  const clx = Buffer.concat([Buffer.from([2]), Buffer.alloc(4), plc, pcd]);
  clx.writeUInt32LE(plc.length + pcd.length, 1);
  word.writeUInt32LE(0, 418); word.writeUInt32LE(clx.length, 422);
  return compound({ WordDocument: word, '1Table': clx });
}
writeFileSync(join(out, 'guest-list.doc'), doc());

// ---------- PDFs through Chrome ----------
const { chromium } = await import(join(here, '../../node_modules/playwright-core/index.mjs'));
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
const page = await browser.newPage();
const style = `<style>body{font:10px Helvetica,Arial,sans-serif;margin:0}h1{font-size:15px;margin:0 0 4px}table{border-collapse:collapse;width:100%}
th,td{border:1px solid #999;padding:2px 4px;text-align:left;white-space:nowrap}thead{display:table-header-group}.sheet{page-break-after:always}
.foot{margin-top:6px;color:#555}.names p{margin:0;font-size:13px;line-height:1.55}</style>`;
const footer = '<div style="font-size:8px;width:100%;text-align:center;color:#555">Synthetic test data · Page <span class="pageNumber"></span> of <span class="totalPages"></span></div>';
const pdf = async (html, file, landscape = false) => {
  await page.setContent(style + html, { waitUntil: 'load' });
  await page.pdf({ path: join(out, file), format: 'A4', landscape, margin: { top: '12mm', bottom: '14mm', left: '8mm', right: '8mm' },
    displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: footer });
};
await pdf(`<h1>Sharma–Deshpande wedding · Guest list</h1><p>Prepared 1 December 2026 · ${rows.length} guests</p><table><thead><tr>${COLUMNS.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>` +
  rows.map(r => '<tr>' + r.map(c => `<td>${esc(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>', 'guest-list.pdf', true);
// Names only: 16 pages of 25, each with a title, a date line and a heading, as a printed invitation list would have.
const pages = [];
for (let i = 0; i < 400; i += 25) pages.push(roster.guests.slice(i, i + 25));
await pdf(pages.map((list, i) => `<div class="sheet names"><h1>Sharma–Deshpande wedding</h1><p>Invitation list, sent 1 December 2026</p><p><b>Name</b></p>` +
  list.map(g => `<p>${esc(g.name)}</p>`).join('') + '</div>').join(''), 'names-only.pdf');
// Scanned copy of the names list: each page is a photograph-like JPEG, with no text layer.
const shots = [];
for (const [i, list] of pages.slice(0, 4).entries()) {
  await page.setViewportSize({ width: 820, height: 1160 });
  await page.setContent(style + `<div class="names" style="padding:40px;transform:rotate(0.4deg);filter:contrast(.9) blur(.25px);background:#fbfaf6"><h1>Invitation list · page ${i + 1}</h1>` +
    list.map(g => `<p style="font-size:20px">${esc(g.name)}</p>`).join('') + '</div>');
  shots.push((await page.screenshot({ type: 'jpeg', quality: 70, fullPage: true })).toString('base64'));
}
await page.setContent(`<style>@page{margin:0}body{margin:0}img{width:100%;page-break-after:always;display:block}</style>` + shots.map(s => `<img src="data:image/jpeg;base64,${s}">`).join(''));
await page.pdf({ path: join(out, 'scanned-names.pdf'), format: 'A4', printBackground: true });
await browser.close();
console.log('Wrote synthetic fixtures to', out);
