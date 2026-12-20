"""Bounded guest-list extraction. Source rows stay reviewable; no macros or formulas execute.

Every reader turns a document into tables of text cells with a provenance for each row
(page and line, or sheet and row). One shared step then finds the heading row, maps the
columns, and builds guests with stable opaque IDs. Unmapped columns are kept verbatim in
each guest's `source`, so nothing from the original list is lost.
"""
import csv
import hashlib
import io
import json
import math
import re
import shutil
import struct
import subprocess
import unicodedata
import zipfile
from itertools import islice
from xml.etree import ElementTree as ET

from .limits import MAX_GUESTS, MAX_DOCUMENT_BYTES

MAX_ROWS = MAX_GUESTS
MAX_EXPANDED = 64 * 1024 * 1024
MAX_PDF_PAGES = 100
MAX_OCR_PAGES = 30
OCR_SECONDS = 30
MAX_IMAGE_BYTES = 20 * 1024 * 1024
HEADER_SEARCH = 25
NS = {'x': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
      'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
      'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
      'rel': 'http://schemas.openxmlformats.org/package/2006/relationships'}
ALIASES = {
    'name': 'name', 'fullname': 'name', 'guestname': 'name', 'firstname': 'first', 'lastname': 'last',
    'family': 'family', 'familyname': 'family', 'group': 'family', 'party': 'family', 'household': 'family',
    'rsvp': 'rsvp', 'status': 'rsvp', 'attendance': 'attendance', 'meal': 'meal', 'mealchoice': 'meal',
    'dietary': 'dietary', 'dietaryrequirements': 'dietary', 'dietaryinstructions': 'dietary',
    'wheelchair': 'wheelchair', 'wheelchairrequired': 'wheelchair', 'warm': 'warmRequired',
    'warmth': 'warmRequired', 'warmrequired': 'warmRequired', 'warmpreferred': 'warmPreferred',
    'highchair': 'highchair', 'highchairrequired': 'highchair', 'role': 'role', 'weddingrole': 'role',
    'type': 'type', 'guesttype': 'type', 'gender': 'gender', 'gendermarker': 'gender',
    'interests': 'interests', 'interesttags': 'interests', 'favourites': 'favorites', 'favorites': 'favorites',
    'notes': 'notes', 'plannernotes': 'notes', 'needs': 'needs', 'otherneeds': 'needs',
    'accessibility': 'needs', 'accessibilityneeds': 'needs', 'specialneeds': 'needs', 'seatingneeds': 'needs',
    'seatingrequirements': 'needs', 'seatneeds': 'needs', 'requirements': 'needs',
    'priority': 'priority', 'attendancestatus': 'attendance', 'rsvpstatus': 'rsvp',
    'guestid': 'externalId', 'id': 'externalId', 'guestno': 'externalId', 'guestnumber': 'externalId',
    'externalid': 'externalId', 'familyid': 'familyId', 'householdid': 'familyId', 'familycode': 'familyId',
    'groupid': 'familyId', 'side': 'side', 'brideorgroom': 'side', 'brideorgroomside': 'side',
    'relationship': 'relation', 'relation': 'relation', 'relationtocouple': 'relation',
    'agegroup': 'ageGroup', 'agecategory': 'ageGroup', 'age': 'ageGroup',
    'nickname': 'aliases', 'nicknames': 'aliases', 'alias': 'aliases', 'aliases': 'aliases', 'alsoknownas': 'aliases',
    'aka': 'aliases', 'pukaarnaam': 'aliases', 'goodname': 'aliases',
}
HEADINGS = {'name', 'names', 'guest', 'guests', 'guestlist', 'guestname', 'guestnames', 'invitationlist', 'invitees'}
STATUSES = {'confirmed': 'confirmed', 'yes': 'confirmed', 'attending': 'confirmed', 'accepted': 'confirmed',
            'declined': 'declined', 'no': 'declined', 'regret': 'declined', 'regrets': 'declined',
            'pending': 'pending', 'awaiting reply': 'pending', 'awaiting': 'pending', 'maybe later': 'pending', '': 'pending'}


def clean(value):
    return unicodedata.normalize('NFKC', str(value if value is not None else '')).strip()


def normalized(value):
    return re.sub(r'[^a-z0-9]', '', clean(value).lower())


def name_key(value):
    """Compare names ignoring case, accents, punctuation and spacing, in any script."""
    text = unicodedata.normalize('NFKD', clean(value)).casefold()
    text = ''.join(c for c in text if not unicodedata.combining(c))
    return ' '.join(re.sub(r'[^\w\s]', ' ', text).split())


def safe_zip(data):
    z = zipfile.ZipFile(io.BytesIO(data))
    entries = z.infolist()
    if len(entries) > 2000 or sum(i.file_size for i in entries) > MAX_EXPANDED:
        z.close()
        raise ValueError('The document expands beyond the import limit.')
    return z


class Table:
    """Rows of text cells, each with where it came from."""

    def __init__(self, label=None):
        self.rows, self.places, self.label = [], [], label

    def add(self, cells, place):
        self.rows.append([clean(c) for c in cells])
        self.places.append(place)
        if len(self.rows) > MAX_ROWS + HEADER_SEARCH:
            raise ValueError('The document exceeds the 5,000-row import limit.')


# ---------------------------------------------------------------- spreadsheets

def column_index(address):
    letters = re.match(r'([A-Z]+)', address or '')
    if not letters:
        return None
    index = 0
    for letter in letters.group(1):
        index = index * 26 + ord(letter) - 64
    return index - 1


def xlsx_tables(data, notes):
    with safe_zip(data) as z:
        names = z.namelist()
        if 'xl/vbaProject.bin' in names:
            notes.append('Macros in this workbook were ignored and not run.')
        sheets = []
        # Workbook order, as the user sees the tabs. Without a workbook part, numeric file order.
        if 'xl/workbook.xml' in names and 'xl/_rels/workbook.xml.rels' in names:
            rels = {r.get('Id'): r.get('Target') for r in ET.fromstring(z.read('xl/_rels/workbook.xml.rels')).findall('rel:Relationship', NS)}
            for sheet in ET.fromstring(z.read('xl/workbook.xml')).findall('.//x:sheets/x:sheet', NS):
                target = rels.get(sheet.get(f"{{{NS['r']}}}id"), '')
                path = target.lstrip('/') if target.startswith('/') else 'xl/' + target
                if path in names:
                    sheets.append((sheet.get('name') or path, path))
        if not sheets:
            files = [n for n in names if re.fullmatch(r'xl/worksheets/sheet\d+\.xml', n)]
            files.sort(key=lambda n: int(re.search(r'(\d+)\.xml$', n).group(1)))
            sheets = [(f'Sheet {n + 1}', f) for n, f in enumerate(files)]
        if not sheets:
            raise ValueError('No spreadsheet worksheet was found.')
        strings = []
        if 'xl/sharedStrings.xml' in names:
            shared = ET.fromstring(z.read('xl/sharedStrings.xml'))
            strings = [''.join(t.text or '' for t in item.findall('.//x:t', NS)) for item in shared.findall('x:si', NS)]
        tables = []
        for label, path in sheets:
            table = Table(label)
            for row in ET.fromstring(z.read(path)).findall('.//x:sheetData/x:row', NS):
                values = []
                for cell in row.findall('x:c', NS):
                    index = column_index(cell.get('r', ''))
                    if index is None:
                        continue
                    if index > 200:
                        raise ValueError('The worksheet has too many columns.')
                    while len(values) <= index:
                        values.append('')
                    raw = cell.findtext('x:v', default='', namespaces=NS)
                    if cell.get('t') == 's':
                        raw = strings[int(raw)] if raw.isdigit() and int(raw) < len(strings) else ''
                    elif cell.get('t') == 'inlineStr':
                        raw = ''.join(t.text or '' for t in cell.findall('.//x:t', NS))
                    values[index] = raw
                table.add(values, {'sheet': label, 'row': int(row.get('r') or len(table.rows) + 1)})
            tables.append(table)
        return tables


def ole_streams(data):
    """Read the streams of an OLE compound file (legacy .xls and .doc). Nothing is executed."""
    if data[:8] != bytes.fromhex('d0cf11e0a1b11ae1') or len(data) < 512:
        raise ValueError('Invalid Word or Excel file.')
    sector = 1 << struct.unpack_from('<H', data, 30)[0]
    mini = 1 << struct.unpack_from('<H', data, 32)[0]
    if sector not in (512, 4096) or mini != 64:
        raise ValueError('Invalid Word or Excel file.')
    fat_count, dir_start, cutoff, minifat_start, minifat_count, difat_start, difat_count = (
        struct.unpack_from('<I', data, o)[0] for o in (44, 48, 56, 60, 64, 68, 72))
    total = (len(data) - 512) // sector
    if fat_count > total or difat_count > total:
        raise ValueError('Invalid Word or Excel file.')

    def block(n):
        if n >= total:
            raise ValueError('Invalid Word or Excel file.')
        return data[512 + n * sector: 512 + (n + 1) * sector]

    fat_sectors = list(struct.unpack_from('<109I', data, 76))
    current = difat_start
    for _ in range(difat_count):
        values = struct.unpack(f'<{sector // 4}I', block(current))
        fat_sectors += values[:-1]
        current = values[-1]
    fat = []
    for n in fat_sectors[:fat_count]:
        fat += struct.unpack(f'<{sector // 4}I', block(n))

    def chain(start, table, limit):
        seen = []
        while start < 0xFFFFFFFA:
            if start >= len(table) or len(seen) > limit:
                raise ValueError('Invalid Word or Excel file.')
            seen.append(start)
            start = table[start]
        return seen

    def read(start, size):
        return b''.join(block(n) for n in chain(start, fat, total))[:size]

    directory = read(dir_start, total * sector)
    entries = []
    for o in range(0, len(directory) - 127, 128):
        length = struct.unpack_from('<H', directory, o + 64)[0]
        kind = directory[o + 66]
        if kind not in (1, 2, 5) or length > 64:
            continue
        name = directory[o:o + max(length - 2, 0)].decode('utf-16le', 'replace')
        start, size = struct.unpack_from('<II', directory, o + 116)
        entries.append((name, kind, start, size))
    if not entries or entries[0][1] != 5:
        raise ValueError('Invalid Word or Excel file.')
    root = entries[0]
    ministream = read(root[2], root[3]) if root[3] else b''
    minifat = []
    if minifat_count:
        raw = read(minifat_start, minifat_count * sector)
        minifat = list(struct.unpack(f'<{len(raw) // 4}I', raw))
    streams = {}
    for name, kind, start, size in entries[1:]:
        if kind != 2:
            streams.setdefault('/storages', []).append(name)
            continue
        if size > MAX_EXPANDED:
            raise ValueError('The document expands beyond the import limit.')
        if size < cutoff:
            streams[name] = b''.join(ministream[n * mini:(n + 1) * mini] for n in chain(start, minifat, len(minifat)))[:size]
        else:
            streams[name] = read(start, size)
    return streams


def biff_records(stream):
    offset = 0
    while offset + 4 <= len(stream):
        kind, length = struct.unpack_from('<HH', stream, offset)
        yield offset, kind, stream[offset + 4:offset + 4 + length]
        offset += 4 + length


def biff_string(buffer, offset, wide_length=True):
    """An XLUnicodeString: returns the text and the offset after it."""
    if wide_length:
        count, = struct.unpack_from('<H', buffer, offset)
        offset += 2
    else:
        count = buffer[offset]
        offset += 1
    flags = buffer[offset]
    offset += 1
    runs = ext = 0
    if flags & 0x08:
        runs, = struct.unpack_from('<H', buffer, offset)
        offset += 2
    if flags & 0x04:
        ext, = struct.unpack_from('<I', buffer, offset)
        offset += 4
    size = count * (2 if flags & 1 else 1)
    raw = buffer[offset:offset + size]
    text = raw.decode('utf-16le' if flags & 1 else 'latin-1', 'replace')
    return text, offset + size + runs * 4 + ext


def shared_strings(chunks):
    """The SST and its CONTINUE records. A string may break across records; each piece restates its width."""
    strings = []
    chunk, offset = 0, 8
    total, = struct.unpack_from('<I', chunks[0], 4)
    data = chunks
    for _ in range(total):
        if offset >= len(data[chunk]):
            chunk, offset = chunk + 1, 0
            if chunk >= len(data):
                break
        buffer = data[chunk]
        count, = struct.unpack_from('<H', buffer, offset)
        flags = buffer[offset + 2]
        offset += 3
        runs = ext = 0
        if flags & 0x08:
            runs, = struct.unpack_from('<H', buffer, offset)
            offset += 2
        if flags & 0x04:
            ext, = struct.unpack_from('<I', buffer, offset)
            offset += 4
        text, wide = '', flags & 1
        while len(text) < count:
            if offset >= len(data[chunk]):
                chunk, offset = chunk + 1, 0
                wide = data[chunk][0] & 1
                offset = 1
            buffer = data[chunk]
            want = count - len(text)
            available = (len(buffer) - offset) // (2 if wide else 1)
            take = min(want, available)
            size = take * (2 if wide else 1)
            text += buffer[offset:offset + size].decode('utf-16le' if wide else 'latin-1', 'replace')
            offset += size
        skip = runs * 4 + ext
        while skip:
            room = len(data[chunk]) - offset
            if skip <= room:
                offset += skip
                skip = 0
            else:
                skip -= room
                chunk, offset = chunk + 1, 0
        strings.append(text)
    return strings


def rk_number(value):
    number = struct.unpack('<d', struct.pack('<Q', (value & 0xFFFFFFFC) << 32))[0] if not value & 2 else float(value >> 2 if value < 0x80000000 else (value >> 2) - (1 << 30))
    return number / 100 if value & 1 else number


def number_text(value):
    return str(int(value)) if math.isfinite(value) and value == int(value) else repr(value)


def xls_tables(data, notes):
    streams = ole_streams(data)
    if any(n.upper().startswith('_VBA') or n.upper() == 'VBA' for n in streams.get('/storages', [])):
        notes.append('Macros in this workbook were ignored and not run.')
    book = streams.get('Workbook') or streams.get('Book')
    if not book:
        raise ValueError('No spreadsheet worksheet was found.')
    sheets, sst_chunks, in_sst = [], [], False
    for offset, kind, body in biff_records(book):
        if kind == 0x002F:
            raise ValueError('Please provide a workbook without password protection.')
        if kind == 0x0085 and len(body) >= 8:
            if body[5] == 0:  # worksheets only, not charts or macro sheets
                name, _ = biff_string(body, 6, wide_length=False)
                sheets.append((name, struct.unpack_from('<I', body, 0)[0]))
        elif kind == 0x00FC:
            sst_chunks, in_sst = [body], True
            continue
        elif kind == 0x003C and in_sst:
            sst_chunks.append(body)
            continue
        elif kind == 0x000A:
            break
        in_sst = False
    strings = shared_strings(sst_chunks) if sst_chunks else []
    tables = []
    for label, start in sheets:
        cells = {}
        pending = None
        for offset, kind, body in biff_records(book[start:]):
            if kind == 0x000A:
                break
            if kind in (0x00FD, 0x0204, 0x0203, 0x027E, 0x0205, 0x0006) and len(body) >= 6:
                row, col = struct.unpack_from('<HH', body, 0)
            if kind == 0x00FD and len(body) >= 10:
                index, = struct.unpack_from('<I', body, 6)
                cells[row, col] = strings[index] if index < len(strings) else ''
            elif kind == 0x0204:
                cells[row, col] = biff_string(body, 6)[0]
            elif kind == 0x0203 and len(body) >= 14:
                cells[row, col] = number_text(struct.unpack_from('<d', body, 6)[0])
            elif kind == 0x027E and len(body) >= 10:
                cells[row, col] = number_text(rk_number(struct.unpack_from('<I', body, 6)[0]))
            elif kind == 0x00BD and len(body) >= 6:
                row, first = struct.unpack_from('<HH', body, 0)
                for i in range((len(body) - 6) // 6):
                    cells[row, first + i] = number_text(rk_number(struct.unpack_from('<I', body, 4 + i * 6 + 2)[0]))
            elif kind == 0x0205 and len(body) >= 8:
                cells[row, col] = ('TRUE' if body[6] else 'FALSE') if body[7] == 0 else ''
            elif kind == 0x0006 and len(body) >= 14:
                # A formula's cached result only; the formula itself is never evaluated.
                if body[12:14] == b'\xff\xff' and body[6] == 0:
                    pending = (row, col)
                elif body[12:14] != b'\xff\xff':
                    cells[row, col] = number_text(struct.unpack_from('<d', body, 6)[0])
            elif kind == 0x0207 and pending:
                cells[pending] = biff_string(body, 0)[0]
                pending = None
            if len(cells) > (MAX_ROWS + HEADER_SEARCH) * 200:
                raise ValueError('The document exceeds the 5,000-row import limit.')
        table = Table(label)
        if cells:
            width = max(c for _, c in cells) + 1
            if width > 201:
                raise ValueError('The worksheet has too many columns.')
            for row in sorted({r for r, _ in cells}):
                table.add([cells.get((row, c), '') for c in range(width)], {'sheet': label, 'row': row + 1})
        tables.append(table)
    return tables


# ---------------------------------------------------------------- word processing

def docx_tables(data, notes):
    with safe_zip(data) as z:
        if 'word/vbaProject.bin' in z.namelist():
            notes.append('Macros in this document were ignored and not run.')
        root = ET.fromstring(z.read('word/document.xml'))
    body = root.find('w:body', NS)
    text = lambda node: ''.join(t.text or '' for t in node.iter(f"{{{NS['w']}}}t"))
    paragraphs, tables = Table('Paragraphs'), []
    for n, child in enumerate(list(body) if body is not None else [], 1):
        tag = child.tag.rsplit('}', 1)[-1]
        if tag == 'p':
            paragraphs.add([text(child)], {'paragraph': n})
        elif tag == 'tbl':
            table = Table(f'Table {len(tables) + 1}')
            for r, row in enumerate(child.findall('w:tr', NS), 1):
                table.add([' '.join(text(p) for p in cell.findall('.//w:p', NS)) for cell in row.findall('w:tc', NS)],
                          {'table': len(tables) + 1, 'row': r})
            tables.append(table)
    return tables + [paragraphs]


def doc_text(streams):
    word = streams.get('WordDocument')
    if not word or len(word) < 0x01AA or struct.unpack_from('<H', word, 0)[0] != 0xA5EC:
        raise ValueError('Invalid Word file.')
    flags, = struct.unpack_from('<H', word, 0x0A)
    if flags & 0x0100:
        raise ValueError('Please provide a document without password protection.')
    table = streams.get('1Table' if flags & 0x0200 else '0Table', b'')
    fc, lcb = struct.unpack_from('<II', word, 0x01A2)
    clx = table[fc:fc + lcb]
    offset = 0
    while offset < len(clx) and clx[offset] == 1:  # property modifiers, skipped
        offset += 3 + struct.unpack_from('<H', clx, offset + 1)[0]
    if offset >= len(clx) or clx[offset] != 2:
        raise ValueError('Invalid Word file.')
    size, = struct.unpack_from('<I', clx, offset + 1)
    plc = clx[offset + 5:offset + 5 + size]
    count = (len(plc) - 4) // 12
    cps = struct.unpack_from(f'<{count + 1}I', plc, 0)
    text = []
    for i in range(count):
        position, = struct.unpack_from('<I', plc, (count + 1) * 4 + i * 8 + 2)
        chars = cps[i + 1] - cps[i]
        if chars < 0 or chars > MAX_EXPANDED:
            raise ValueError('Invalid Word file.')
        if position & 0x40000000:
            start = (position & ~0x40000000) // 2
            text.append(word[start:start + chars].decode('cp1252', 'replace'))
        else:
            text.append(word[position:position + chars * 2].decode('utf-16le', 'replace'))
    return ''.join(text)


def doc_tables(data, notes):
    streams = ole_streams(data)
    if 'Macros' in streams.get('/storages', []):
        notes.append('Macros in this document were ignored and not run.')
    text = doc_text(streams)
    # Paragraphs end with \r. A table cell ends with \x07 and each row with one more \x07.
    # The first row fixes the number of cells, so empty cells are not mistaken for a row end.
    paragraphs, tables, table, cells, buffer, width = Table('Paragraphs'), [], None, [], '', None
    for ch in text:
        if ch == '\x07':
            if table is None:
                table, width = Table(f'Table {len(tables) + 1}'), None
                tables.append(table)
            if (width is None and buffer == '' and cells) or (width is not None and len(cells) == width):
                width = width or len(cells)
                table.add(cells, {'table': len(tables), 'row': len(table.rows) + 1})
                cells = []
            else:
                cells.append(buffer)
            buffer = ''
        elif ch == '\r':
            if cells:
                buffer += ' '
            else:
                if table is not None and not cells:
                    table = None
                paragraphs.add([buffer], {'paragraph': len(paragraphs.rows) + 1})
                buffer = ''
        elif ch >= ' ' or ch == '\t':
            buffer += ch
    if buffer.strip():
        paragraphs.add([buffer], {'paragraph': len(paragraphs.rows) + 1})
    return tables + [paragraphs]


# ---------------------------------------------------------------- PDF

def page_images(page):
    """Image bytes Tesseract can read: JPEG as stored, or 8-bit raw pixels as PNM."""
    try:
        objects = page['/Resources']['/XObject']
    except (KeyError, TypeError):
        return []
    images = []
    for item in objects.values():
        image = item.get_object()
        if image.get('/Subtype') != '/Image':
            continue
        filters = image.get('/Filter')
        filters = [filters] if isinstance(filters, str) else list(filters or [])
        raw = image._data if hasattr(image, '_data') else b''
        if len(raw) > MAX_IMAGE_BYTES:
            raise ValueError('A scanned page is too large to read.')
        if filters in (['/DCTDecode'], ['/JPXDecode']):
            images.append(raw)
        elif image.get('/BitsPerComponent') == 8:
            space = image.get('/ColorSpace')
            components = {'/DeviceRGB': 3, '/DeviceGray': 1}.get(space if isinstance(space, str) else '')
            if components is None and isinstance(space, list) and space and space[0] == '/ICCBased':
                components = int(space[1].get_object().get('/N', 3))
            if components in (1, 3):
                width, height = int(image['/Width']), int(image['/Height'])
                pixels = image.get_data()
                if len(pixels) == width * height * components:
                    images.append(f"P{5 if components == 1 else 6}\n{width} {height}\n255\n".encode() + pixels)
    return images


def ocr(image):
    tool = shutil.which('tesseract')
    if not tool:
        raise ValueError('This PDF is a scanned image and OCR is not available here. Upload a text PDF, CSV or spreadsheet.')
    try:
        result = subprocess.run([tool, 'stdin', 'stdout', '--psm', '6', '-l', 'eng'], input=image, capture_output=True,
                                timeout=OCR_SECONDS, env={'OMP_THREAD_LIMIT': '1', 'PATH': '/usr/bin:/bin'}, check=False)
    except subprocess.TimeoutExpired as exc:
        raise ValueError('Reading the scanned page took too long. Upload a text PDF or CSV.') from exc
    return [ocr_case(line) for line in result.stdout.decode('utf-8', 'replace').splitlines()] if result.returncode == 0 else []


def ocr_case(line):
    """OCR often reads a capital I as a lowercase l. In a line of capitalised words, fix that one confusion."""
    words = line.split()
    if len(words) < 2 or not all(w[:1].isupper() or re.fullmatch(r'l[a-z]{2,}', w) for w in words):
        return line
    return ' '.join('I' + w[1:] if re.fullmatch(r'l[a-z]{2,}', w) else w for w in words)


def chunks(line):
    """Text runs separated by two or more spaces, with where each starts."""
    return [(m.start(), m.group()) for m in re.finditer(r'\S+(?: \S+)*', line)]


def is_heading(cells):
    labels = [ALIASES.get(normalized(text)) for text in cells]
    return len(cells) > 1 and ('name' in labels or {'first', 'last'} <= set(labels)) and sum(bool(l) for l in labels) >= 2


def heading(line):
    """A heading line, read either by delimiter (`|`, `,`, `;`, tab) or by column position."""
    for sep in ('|', ',', ';', '\t'):
        if sep in line:
            cells = [c.strip() for c in next(csv.reader([line], delimiter=sep, skipinitialspace=True))]
            if is_heading(cells):
                return sep, cells
    found = chunks(line)
    if is_heading([text for _, text in found]):
        return [start for start, _ in found], [text for _, text in found]
    return None


def split_line(line, layout):
    if isinstance(layout, str):
        return [c.strip() for c in next(csv.reader([line], delimiter=layout, skipinitialspace=True))]
    return by_position(line, layout)


def by_position(line, starts):
    """Put each run of a layout line under the heading it starts beneath. Empty cells stay empty."""
    cells = [''] * len(starts)
    for start, text in chunks(line):
        while text:
            column = max([i for i, s in enumerate(starts) if s <= start + 2] or [0])
            end = start + len(text)
            # A run that crosses into the next column is split at the space nearest that column.
            if column + 1 < len(starts) and end > starts[column + 1] + 1 and ' ' in text:
                cut = text.rfind(' ', 0, starts[column + 1] - start + 2)
                if cut > 0:
                    cells[column] = (cells[column] + ' ' + text[:cut]).strip()
                    start, text = start + cut + 1, text[cut + 1:]
                    continue
            cells[column] = (cells[column] + ' ' + text).strip()
            break
    return cells


def pdf_tables(data, notes):
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise ValueError('Please provide a PDF without password protection.')
        if len(reader.pages) > MAX_PDF_PAGES:
            raise ValueError('PDF exceeds the 100-page import limit.')
        pages, scanned = [], 0
        for page_no, page in enumerate(reader.pages, 1):
            body = page.extract_text(extraction_mode='layout') if '/Contents' in page else ''
            lines = [unicodedata.normalize('NFKC', line).rstrip() for line in (body or '').splitlines()]
            lines = [line for line in lines if line.strip()]
            if not lines:
                images = page_images(page)
                if images:
                    scanned += 1
                    if scanned > MAX_OCR_PAGES:
                        raise ValueError(f'Scanned PDFs are read up to {MAX_OCR_PAGES} pages. Upload a text PDF or CSV.')
                    lines = [unicodedata.normalize('NFKC', l).rstrip() for image in images for l in ocr(image) if l.strip()]
            pages.append(lines)
    except (PdfReadError, csv.Error) as exc:
        raise ValueError('Please upload a readable text PDF or a CSV file.') from exc
    if not any(pages):
        raise ValueError('No text found in this PDF. Upload a text-based guest list or CSV.')
    if scanned:
        notes.append(f'{scanned} scanned page{"s" if scanned > 1 else ""} read by OCR; check every name against the original.')
    table, starts, header = Table('PDF'), None, None
    for page_no, lines in enumerate(pages, 1):
        for line_no, line in enumerate(lines, 1):
            found = heading(line)
            if found:
                starts, labels = found
                if header is None:
                    header = labels
                    table.add(labels, {'page': page_no, 'line': line_no, 'heading': True})
                continue  # A repeated heading on a later page only refreshes the column positions.
            if starts:
                table.add(split_line(line, starts), {'page': page_no, 'line': line_no})
            else:
                table.add([line.strip()], {'page': page_no, 'line': line_no})
    table.ocr = bool(scanned)
    table.pages = pages
    return [table]


# ---------------------------------------------------------------- text

def text_tables(data, extension):
    text = data.decode('utf-8-sig')
    table = Table('Text')
    if extension == 'txt':
        lines = text.splitlines()
        if len(lines) > MAX_ROWS + HEADER_SEARCH:
            raise ValueError('The document exceeds the 5,000-row import limit.')
        for n, line in enumerate(lines, 1):
            table.add([line], {'row': n})
        return [table]
    reader = csv.reader(io.StringIO(text), delimiter='\t' if extension == 'tsv' else ',')
    try:
        for n, row in enumerate(islice(reader, MAX_ROWS + HEADER_SEARCH + 1), 1):
            table.add(row, {'row': n})
    except csv.Error as exc:
        raise ValueError('Invalid CSV or TSV data. Check the field sizes and separators.') from exc
    return [table]


def json_tables(data):
    parsed = json.loads(data.decode('utf-8-sig'))
    if not isinstance(parsed, list) or any(not isinstance(item, (dict, str)) for item in parsed):
        raise ValueError('JSON must contain an array of guest objects or names.')
    if len(parsed) > MAX_ROWS:
        raise ValueError('The document exceeds the 5,000-row import limit.')
    table = Table('JSON')
    if all(isinstance(item, str) for item in parsed):
        for n, item in enumerate(parsed, 1):
            table.add([item], {'row': n})
    elif all(isinstance(item, dict) for item in parsed):
        headers = list(dict.fromkeys(key for item in parsed for key in item))
        table.add(headers, {'row': 0})
        table.raw = {}
        for n, item in enumerate(parsed, 1):
            table.add(['' if isinstance(item.get(k), (list, dict)) else item.get(k, '') for k in headers], {'row': n})
            table.raw[len(table.rows) - 1] = item
    else:
        raise ValueError('Use either guest objects or names, not a mixture.')
    return [table]


# ---------------------------------------------------------------- shared row handling

def find_header(rows):
    for i, row in enumerate(rows[:HEADER_SEARCH]):
        labels = [ALIASES.get(normalized(v)) for v in row]
        if 'name' in labels or ('first' in labels and 'last' in labels):
            if len(row) > 1 or normalized(row[0]) in ('name', 'fullname', 'guestname'):
                return i, labels
    return None, None


PAGE = re.compile(r'^(page\s*)?\d+(\s*(of|/)\s*\d+)?$|page\s*\d+\s*(of|/)\s*\d+', re.I)
NUMBERING = re.compile(r'^\s*(?:\(?\d{1,4}[.)\]]|[-*•●▪])\s+')


def plausible_name(text):
    if not text or len(text) > 80 or len(text.split()) > 8:
        return False
    if any(ch.isdigit() for ch in text):
        return False
    letters = sum(1 for ch in text if unicodedata.category(ch).startswith('L') or unicodedata.category(ch).startswith('M'))
    return letters >= 2 and all(unicodedata.category(ch)[0] in 'LMZ' or ch in ".'’-&()," for ch in text)


def furniture(pages):
    """Lines repeated at the top or bottom of most pages: titles, dates and page numbers."""
    if len(pages) < 2:
        return set()
    seen = {}
    for lines in pages:
        for line in set(lines[:3] + lines[-3:]):
            key = re.sub(r'\d+', '#', name_key(line))
            seen[key] = seen.get(key, 0) + 1
    return {key for key, count in seen.items() if count >= 2 and count >= 0.3 * len(pages)}


def names_only(table, skipped, unresolved):
    """One name per line. Page furniture and headings are skipped and reported, never imported."""
    repeated = furniture(getattr(table, 'pages', []))
    rows = []
    for cells, place in zip(table.rows, table.places):
        text = ' '.join(c for c in cells if c).strip()
        if not text:
            continue
        key = name_key(text)
        if re.sub(r'\d+', '#', key) in repeated:
            skipped.append({**place, 'text': text[:200], 'reason': 'Repeated page title or footer.'})
        elif PAGE.search(text) and not plausible_name(text):
            skipped.append({**place, 'text': text[:200], 'reason': 'Page number.'})
        elif key.replace(' ', '') in HEADINGS:
            skipped.append({**place, 'text': text[:200], 'reason': 'Column heading.'})
        else:
            name = NUMBERING.sub('', text).strip()
            if plausible_name(name):
                rows.append(({'name': name}, place, {'Name': text}))
            else:
                unresolved.append({**place_row(place), 'reason': 'Not recognisable as a guest name; check this line.', 'values': [text]})
    return rows


def place_row(place):
    return {'row': place.get('row') or place.get('line') or place.get('paragraph') or 0,
            **{k: v for k, v in place.items() if k in ('page', 'sheet', 'table')}}


def guest_id(scope, key):
    return 'g_' + hashlib.sha256(f'{scope}\x1f{key}'.encode()).hexdigest()[:24]


SIDES = {'bride': 'bride', 'brides': 'bride', 'bridesside': 'bride', 'groom': 'groom', 'grooms': 'groom',
         'groomsside': 'groom', 'both': 'both', 'mutual': 'both', 'common': 'both'}
AGE_TYPES = {'infant': 'infant', 'baby': 'infant', 'toddler': 'infant', 'child': 'child', 'kid': 'child', 'children': 'child',
             'teen': 'child', 'adult': 'adult', 'senior': 'adult', 'elder': 'adult', 'elderly': 'adult'}
NEED_FLAGS = (('wheelchair', 'wheelchair'), ('warmth', 'warmRequired'), ('warm', 'warmRequired'), ('highchair', 'highchair'),
              ('high chair', 'highchair'))


KNOWN_FROM = {'rsvp': {'rsvp', 'attendance'}, 'meal': {'meal'}, 'family': {'family', 'familyId'}, 'side': {'side'},
              'relation': {'relation', 'role'}, 'type': {'type', 'ageGroup'},
              'needs': {'needs', 'wheelchair', 'warmRequired', 'highchair'}}


PLACEHOLDERS = {'none', 'n/a', 'na', 'nil', '-', '–', '—', 'not applicable'}
FREE_TEXT = ('needs', 'notes', 'dietary', 'interests', 'favorites', 'aliases')


def build_guest(fields, raw, place, extension, flags_given):
    """One source row to one guest, or a reason it needs review."""
    # A literal "None" or "N/A" in a free-text column means nothing stated, not a value.
    fields = {k: ('' if k in FREE_TEXT and clean(v).lower() in PLACEHOLDERS else v) for k, v in fields.items()}
    raw = {k: ('' if k in FREE_TEXT and isinstance(v, str) and clean(v).lower() in PLACEHOLDERS else v) for k, v in raw.items()}
    name = fields.get('name') or ' '.join(filter(None, [fields.get('first'), fields.get('last')]))
    if not name:
        return None, 'Missing guest name.'
    raw_rsvp = fields.get('rsvp', '').lower()
    if raw_rsvp not in STATUSES:
        return None, f"Unknown RSVP: {fields['rsvp']}"
    flags = {}
    for flag in ('wheelchair', 'warmRequired', 'warmPreferred', 'highchair'):
        value = clean(fields.get(flag)).lower()
        if value in ('yes', 'true', '1', 'required', 'y'):
            flags[flag] = True
        elif value in ('', 'no', 'false', '0', 'none', 'n'):
            flags[flag] = False
        else:
            return None, f'Unrecognized {flag} value: {value}'
    needs = fields.get('needs', '')
    for word, flag in NEED_FLAGS:
        # A Needs column such as "Warmth; Wheelchair" sets flags not given in their own columns.
        if flag not in flags_given and re.search(r'\b' + word + r'\b', needs, re.I):
            flags[flag] = True
    attendance = fields.get('attendance', '').lower()
    attendance = {'': 'expected', 'not arrived': 'expected', 'yes': 'present', 'no': 'absent',
                  'canceled': 'cancelled'}.get(attendance, attendance)
    if attendance not in ('expected', 'present', 'absent', 'cancelled'):
        return None, f'Unrecognized attendance value: {attendance}'
    rsvp = 'declined' if attendance == 'cancelled' else STATUSES[raw_rsvp]
    if attendance == 'present' and rsvp != 'confirmed':
        return None, 'Confirm the RSVP before marking this guest present.'
    details = {}
    for key in ('role', 'type', 'gender', 'notes', 'needs', 'relation', 'externalId', 'familyId', 'ageGroup'):
        value = fields.get(key)
        if value:
            details[key] = value[:2000]
    if details.get('ageGroup'):
        group = details['ageGroup']
        if re.fullmatch(r'\d{1,3}', group):
            details['age'] = int(group)
            details.setdefault('type', 'infant' if int(group) < 2 else 'child' if int(group) < 13 else 'adult')
        elif normalized(group) in AGE_TYPES:
            details.setdefault('type', AGE_TYPES[normalized(group)])
    if details.get('type'):
        details['type'] = AGE_TYPES.get(normalized(details['type']), details['type'].lower())
    if fields.get('side'):
        side = SIDES.get(normalized(fields['side']))
        if side is None:
            return None, f"Unknown side: {fields['side']}. Use bride, groom or both."
        details['side'] = side
    if fields.get('priority'):
        try:
            priority = float(fields['priority'])
            if not math.isfinite(priority):
                raise ValueError
            details['priority'] = priority
        except ValueError:
            return None, 'Priority must be a number.'
    for key in ('interests', 'favorites'):
        value = raw.get(key)
        if value in (None, '', []):
            continue
        values = value if isinstance(value, list) else re.split(r'[,;|\n]', clean(value))
        if len(values) > 100 or any(not isinstance(v, str) or len(v.strip()) > 200 for v in values):
            return None, f'Check {key}. Use up to 100 short text entries.'
        details[key] = list(dict.fromkeys(v.strip() for v in values if v.strip()))
    if fields.get('aliases'):
        aliases = [a.strip() for a in re.split(r'[,;/|]', clean(fields['aliases'])) if a.strip()]
        if len(aliases) > 10 or any(len(a) > 80 for a in aliases):
            return None, 'Check nicknames. Use up to 10 short names.'
        details['aliases'] = list(dict.fromkeys(aliases))
    family = fields.get('family') or fields.get('familyId') or ''
    guest = {'name': name, 'family': family, 'rsvp': rsvp, 'meal': fields.get('meal', ''), 'dietary': fields.get('dietary', ''),
             'attendance': attendance, 'present': attendance == 'present', **flags, **details}
    return guest, None


def extract(data, filename, scope=''):
    if not data or len(data) > MAX_DOCUMENT_BYTES:
        raise ValueError('Choose a nonempty guest list up to 25 MiB.')
    extension = filename.rsplit('.', 1)[-1].lower()
    if extension in ('xlsx', 'xlsm', 'docx') and not zipfile.is_zipfile(io.BytesIO(data)):
        raise ValueError('Invalid Word or Excel file.')
    if extension in ('xls', 'doc') and data[:8] != bytes.fromhex('d0cf11e0a1b11ae1'):
        raise ValueError('Invalid Word or Excel file.')
    if extension == 'pdf' and not data.startswith(b'%PDF-'):
        raise ValueError('Invalid PDF file.')
    if extension in ('csv', 'tsv', 'txt', 'json') and b'\0' in data:
        raise ValueError('Please upload a UTF-8 text file.')
    notes = []
    try:
        if extension in ('xlsx', 'xlsm'):
            tables = xlsx_tables(data, notes)
        elif extension == 'xls':
            tables = xls_tables(data, notes)
        elif extension in ('csv', 'tsv', 'txt'):
            tables = text_tables(data, extension)
        elif extension == 'json':
            tables = json_tables(data)
        elif extension == 'docx':
            tables = docx_tables(data, notes)
        elif extension == 'doc':
            tables = doc_tables(data, notes)
        elif extension == 'pdf':
            tables = pdf_tables(data, notes)
        else:
            raise ValueError('This file type cannot yet be extracted. Use XLSX, XLSM, XLS, CSV, TSV, JSON, TXT, DOCX, DOC or PDF.')
    except (struct.error, IndexError, ET.ParseError, KeyError, UnicodeDecodeError) as exc:
        if isinstance(exc, UnicodeDecodeError) and extension in ('csv', 'tsv', 'txt', 'json'):
            raise ValueError('Please upload a UTF-8 text file.') from exc
        raise ValueError('This file could not be read. Save it again as XLSX or CSV and retry.') from exc
    if not any(any(any(c for c in r) for r in t.rows) for t in tables):
        return {'guests': [], 'unresolved': [], 'warnings': ['No readable rows were found.'], 'duplicates': [], 'skipped': []}

    unresolved, skipped, candidates, columns = [], [], [], []
    headed = [(t, *find_header(t.rows)) for t in tables]
    # A lone "Name" heading over one column is still a names-only list: page furniture must be filtered.
    headed = [(t, i, labels) for t, i, labels in headed if i is not None and len([l for l in labels if l]) > 1]
    # The limit counts source rows, before headings or page furniture are set aside.
    count = sum(sum(1 for r in t.rows[i + 1:] if any(r)) for t, i, _ in headed) if headed else \
        sum(1 for t in tables for r in t.rows if any(r))
    if count > MAX_ROWS:
        raise ValueError('The document exceeds the 5,000-row import limit.')
    if headed:
        for table, index, labels in headed:
            header = table.rows[index]
            columns.append({'table': table.label, 'headings': header})
            for skip_place, skip_row in zip(table.places[:index], table.rows[:index]):
                if any(skip_row):
                    skipped.append({**skip_place, 'text': ' '.join(c for c in skip_row if c)[:200], 'reason': 'Text above the column headings.'})
            raw_objects = getattr(table, 'raw', {})
            repeated = furniture(getattr(table, 'pages', []))
            for n, (row, place) in enumerate(zip(table.rows[index + 1:], table.places[index + 1:]), index + 1):
                if not any(row):
                    continue
                if [normalized(c) for c in row] == [normalized(c) for c in header]:
                    continue  # A repeated heading row.
                if extension == 'pdf':
                    # Titles and footers repeated on most pages are page furniture, even when the
                    # layout spreads them across the name column.
                    text = ' '.join(c for c in row if c)
                    empty_name = not row[labels.index('name') if 'name' in labels else 0]
                    if re.sub(r'\d+', '#', name_key(text)) in repeated or (empty_name and PAGE.search(text)):
                        skipped.append({**place, 'text': text[:200], 'reason': 'Page title or footer outside the table.'})
                        continue
                fields, raw = {}, {}
                for i, label in enumerate(labels):
                    if label and i < len(row) and label not in fields:
                        fields[label] = row[i]
                if n in raw_objects:
                    source_object = raw_objects[n]
                    for key, value in source_object.items():
                        label = ALIASES.get(normalized(key))
                        if label:
                            raw[label] = value
                            if isinstance(value, bool):
                                fields[label] = 'yes' if value else 'no'
                for label in ('interests', 'favorites'):
                    raw.setdefault(label, fields.get(label))
                source = {header[i] or f'Column {i + 1}': row[i] for i in range(min(len(header), len(row))) if row[i]}
                candidates.append((fields, raw, place, source, {l for l in labels if l}))
    else:
        if any(len([c for c in r if c]) > 1 for t in tables for r in t.rows[:HEADER_SEARCH] if t.label not in ('Paragraphs',)):
            first = next(r for t in tables for r in t.rows if any(r))
            if any(ALIASES.get(normalized(v)) for v in first):
                return {'guests': [], 'unresolved': [{'row': 1, 'reason': 'A name column could not be identified.', 'values': first}],
                        'warnings': ['Add a Name column or provide one name per line.'], 'duplicates': [], 'skipped': []}
            return {'guests': [], 'unresolved': [{'row': 1, 'reason': 'Column headings are required for multiple columns.', 'values': first}],
                    'warnings': [], 'duplicates': [], 'skipped': []}
        for table in tables:
            for fields, place, source in names_only(table, skipped, unresolved):
                candidates.append((fields, {}, place, source, set()))

    if len(candidates) > MAX_ROWS:
        raise ValueError('The document exceeds the 5,000-row import limit.')
    guests, used_ids, occurrences, truncated = [], {}, {}, False
    ocr_read = any(getattr(t, 'ocr', False) for t in tables)
    for fields, raw, place, source, given in candidates:
        guest, reason = build_guest(fields, raw, place, extension, given)
        if reason:
            unresolved.append({**place_row(place), 'reason': reason, 'values': list(source.values())})
            continue
        truncated = truncated or any(len(fields.get(k, '')) > 2000 for k in ('role', 'type', 'gender', 'notes', 'needs'))
        external = guest.get('externalId')
        if external:
            key = 'external:' + name_key(external)
            if key in used_ids:
                unresolved.append({**place_row(place), 'reason': f'Guest ID {external} is used twice; the first is on row {used_ids[key]}.',
                                   'values': list(source.values())})
                continue
        else:
            base = name_key(guest['name']) + '\x1f' + name_key(guest.get('family', ''))
            occurrences[base] = occurrences.get(base, 0) + 1
            key = f'row:{base}\x1f{occurrences[base]}'
        used_ids[key] = place_row(place)['row']
        guest['id'] = guest_id(scope, key)
        guest['sourceRow'] = place_row(place)['row']
        for field in ('page', 'sheet', 'table'):
            if place.get(field):
                guest['source' + field.title()] = place[field]
        guest['source'] = source
        # Fields the document never stated. Defaults such as "pending" are placeholders, not answers.
        unknown = [f for f, labels in KNOWN_FROM.items() if not given & labels]
        if unknown:
            guest['unknown'] = unknown
        if ocr_read:
            guest['ocr'] = True
        guests.append(guest)

    # Same name more than once: kept as separate guests, listed for the planner to review.
    groups = {}
    for guest in guests:
        groups.setdefault(name_key(guest['name']), []).append(guest)
    duplicates = [{'name': same[0]['name'], 'guestIds': [g['id'] for g in same], 'rows': [g['sourceRow'] for g in same],
                   'sameFamily': len({name_key(g.get('family', '')) for g in same}) == 1}
                  for same in groups.values() if len(same) > 1]

    warnings = list(notes)
    if any(g['rsvp'] == 'pending' for g in guests):
        warnings.append('Missing RSVP values are marked pending; review before seating.')
    if truncated:
        warnings.append('Text longer than 2,000 characters was shortened.')
    if not headed and extension in ('pdf', 'docx', 'doc'):
        warnings.append('Text was read as one name per line; review all extracted rows.')
    if skipped:
        warnings.append(f'{len(skipped)} lines were skipped as headings, page titles or footers; review the list of skipped lines.')
    if duplicates:
        warnings.append(f'{len(duplicates)} names appear more than once. They are kept as separate guests; check they are different people.')
    if len(headed) > 1:
        warnings.append('Guests were combined from ' + ', '.join(t.label for t, _, _ in headed) + '.')
    sheet_tables = [t for t in tables if extension in ('xlsx', 'xlsm', 'xls')]
    for table in sheet_tables:
        if table not in [t for t, _, _ in headed] and any(any(r) for r in table.rows):
            warnings.append(f'Sheet “{table.label}” has no Name column and was not imported.')
    return {'guests': guests, 'unresolved': unresolved, 'warnings': warnings, 'duplicates': duplicates,
            'skipped': skipped[:500], 'columns': columns}
