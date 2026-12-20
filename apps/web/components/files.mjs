// Native spreadsheet and PDF files built in the browser, with no libraries.
// xlsx(doc): an Office Open XML workbook (a ZIP of XML parts) with Guests and Tables sheets.
// pdf(doc): a direct PDF of the table rosters. The standard PDF fonts cover Western European text only,
// so characters outside it (Devanagari, Gujarati) are drawn as "?" and counted in pdf(...).replaced; the
// Print studio's "Print / Save PDF" keeps every script.

const encoder = new TextEncoder();

let table;
function crc32(bytes) {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const b of bytes) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// A stored (uncompressed) ZIP archive.
export function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  for (const [name, text] of files) {
    const data = typeof text === 'string' ? encoder.encode(text) : text;
    const path = encoder.encode(name), crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
    local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true);
    local.setUint16(26, path.length, true);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); entry.setUint16(6, 20, true); entry.setUint16(8, 0x0800, true);
    entry.setUint32(16, crc, true); entry.setUint32(20, data.length, true); entry.setUint32(24, data.length, true);
    entry.setUint16(28, path.length, true); entry.setUint32(42, offset, true);
    parts.push(new Uint8Array(local.buffer), path, data);
    central.push(new Uint8Array(entry.buffer), path);
    offset += 30 + path.length + data.length;
  }
  const size = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return concat([...parts, ...central, new Uint8Array(end.buffer)]);
}

function concat(chunks) {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

const xml = v => String(v ?? '').replace(/[^\x09\x0A\x0D\x20-퟿-�]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const column = i => { let s = ''; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };

function sheet(rows) {
  // Inline strings are text, never formulas, so a name such as "=Jai" stays literal.
  const body = rows.map((row, r) => '<row r="' + (r + 1) + '">' + row.map((v, c) => {
    const ref = column(c) + (r + 1);
    return typeof v === 'number' && Number.isFinite(v) ? '<c r="' + ref + '"><v>' + v + '</v></c>'
      : '<c r="' + ref + '" t="inlineStr"' + (r === 0 ? ' s="1"' : '') + '><is><t xml:space="preserve">' + xml(v) + '</t></is></c>';
  }).join('') + '</row>').join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">' +
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>' + body + '</sheetData></worksheet>';
}

export function xlsx(doc) {
  const guests = [['Status', 'Revision', 'Guest', 'RSVP', 'Type', 'Meal', 'Dietary', 'Table', 'Chair', 'Highchair'],
    ...doc.guests.map(g => [doc.status, doc.revision ?? '', g.name, g.rsvp, g.type, g.meal, g.dietary, g.table, g.chair, g.highchair ? 'Yes' : ''])];
  const tables = [['Table', 'Chair', 'Guest', 'Meal', 'Dietary'],
    ...doc.tables.flatMap(t => t.members.map(g => [t.name, g.chair, g.name, g.meal, g.dietary]))];
  const names = ['Guests', 'Tables'];
  const ns = 'http://schemas.openxmlformats.org/', rel = ns + 'officeDocument/2006/relationships';
  return zip([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="' + ns + 'package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      names.map((_, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="' + ns + 'package/2006/relationships">' +
      '<Relationship Id="rId1" Type="' + rel + '/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="' + ns + 'spreadsheetml/2006/main" xmlns:r="' + rel + '"><sheets>' +
      names.map((n, i) => '<sheet name="' + n + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="' + ns + 'package/2006/relationships">' +
      names.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="' + rel + '/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') +
      '<Relationship Id="rId9" Type="' + rel + '/styles" Target="styles.xml"/></Relationships>'],
    ['xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="' + ns + 'spreadsheetml/2006/main">' +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>' +
      '<cellXfs count="2"><xf fontId="0"/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>'],
    ['xl/worksheets/sheet1.xml', sheet(guests)],
    ['xl/worksheets/sheet2.xml', sheet(tables)],
  ]);
}

// Unicode code points that WinAnsiEncoding places outside Latin-1.
const winAnsi = new Map([[0x20ac, 0x80], [0x201a, 0x82], [0x192, 0x83], [0x201e, 0x84], [0x2026, 0x85], [0x2020, 0x86], [0x2021, 0x87],
  [0x2c6, 0x88], [0x2030, 0x89], [0x160, 0x8a], [0x2039, 0x8b], [0x152, 0x8c], [0x17d, 0x8e], [0x2018, 0x91], [0x2019, 0x92],
  [0x201c, 0x93], [0x201d, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97], [0x2dc, 0x98], [0x2122, 0x99], [0x161, 0x9a],
  [0x203a, 0x9b], [0x153, 0x9c], [0x17e, 0x9e], [0x178, 0x9f], [0xb7, 0xb7]]);

export function pdf(doc, {width = 595.28, height = 841.89} = {}) {
  let replaced = 0;
  const text = s => {
    let out = '';
    for (const ch of String(s ?? '').normalize('NFC')) {
      const cp = ch.codePointAt(0);
      const b = winAnsi.get(cp) ?? (cp >= 0x20 && cp <= 0x7e || cp >= 0xa0 && cp <= 0xff ? cp : null);
      if (b === null) { replaced++; out += '?'; continue; }
      out += b === 0x28 || b === 0x29 || b === 0x5c ? '\\' + String.fromCharCode(b) : b < 0x80 ? String.fromCharCode(b) : '\\' + b.toString(8).padStart(3, '0');
    }
    return out;
  };
  const margin = 50, lead = 15, lines = [];
  lines.push(['F2', 16, doc.title || 'Seating chart'], ['F1', 10, [doc.status, doc.revision != null ? 'Revision ' + doc.revision : '', doc.venue, doc.date].filter(Boolean).join(' - ')], null);
  for (const t of doc.tables) {
    if (!t.members.length) continue;
    lines.push(['F2', 12, t.name + ' (' + t.members.length + ')']);
    for (const g of t.members) lines.push(['F1', 10, '   ' + g.chair + '   ' + g.name + (g.meal ? '   ' + g.meal : '') + (g.dietary ? ', ' + g.dietary : '')]);
    lines.push(null);
  }
  const perPage = Math.floor((height - 2 * margin) / lead);
  const pages = [];
  for (let i = 0; i < lines.length; i += perPage) pages.push(lines.slice(i, i + perPage));
  const objects = [];
  const add = body => objects.push(body) + 1; // object 1 is the catalog, so the nth object added is n + 1
  const fonts = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const pagesId = objects.length + 2 + pages.length * 2;
  const kids = pages.map((page, p) => {
    let y = height - margin, stream = '';
    for (const line of page) {
      if (line) stream += 'BT /' + line[0] + ' ' + line[1] + ' Tf ' + margin + ' ' + y.toFixed(2) + ' Td (' + text(line[2]) + ') Tj ET\n';
      y -= lead;
    }
    stream += 'BT /F1 8 Tf ' + (width - margin - 60) + ' ' + (margin / 2) + ' Td (Page ' + (p + 1) + ' of ' + pages.length + ') Tj ET\n';
    const content = add('<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream');
    return add('<< /Type /Page /Parent ' + pagesId + ' 0 R /MediaBox [0 0 ' + width + ' ' + height + '] /Contents ' + content +
      ' 0 R /Resources << /Font << /F1 ' + fonts + ' 0 R /F2 ' + bold + ' 0 R >> >> >>');
  });
  add('<< /Type /Pages /Kids [' + kids.map(k => k + ' 0 R').join(' ') + '] /Count ' + kids.length + ' >>');
  const all = ['<< /Type /Catalog /Pages ' + pagesId + ' 0 R >>', ...objects];
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = all.map((body, i) => { const at = out.length; out += (i + 1) + ' 0 obj\n' + body + '\nendobj\n'; return at; });
  const xref = out.length;
  out += 'xref\n0 ' + (all.length + 1) + '\n0000000000 65535 f \n' + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + (all.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  const bytes = Uint8Array.from(out, c => c.charCodeAt(0));
  return Object.assign(bytes, {replaced, pages: pages.length});
}
