"""Bounded guest-list extraction. Source rows stay reviewable; no macros execute."""
import csv
from itertools import islice
from .limits import MAX_GUESTS, MAX_DOCUMENT_BYTES
import io
import json
import re
import uuid
import zipfile
from xml.etree import ElementTree as ET

MAX_ROWS = MAX_GUESTS
MAX_EXPANDED = 64 * 1024 * 1024
NS = {'x': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', 'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
ALIASES = {
    'name': 'name', 'fullname': 'name', 'guestname': 'name', 'firstname': 'first', 'lastname': 'last',
    'family': 'family', 'familyname': 'family', 'group': 'family', 'party': 'family',
    'rsvp': 'rsvp', 'status': 'rsvp', 'attendance': 'attendance', 'meal': 'meal', 'mealchoice': 'meal',
    'dietary': 'dietary', 'dietaryrequirements': 'dietary', 'wheelchair': 'wheelchair', 'warm': 'warmRequired', 'warmth': 'warmRequired'
}

def clean(value): return str(value if value is not None else '').strip()
def normalized(value): return re.sub(r'[^a-z0-9]', '', clean(value).lower())

def safe_zip(data):
    z = zipfile.ZipFile(io.BytesIO(data))
    entries = z.infolist()
    if len(entries) > 2000 or sum(i.file_size for i in entries) > MAX_EXPANDED:
        z.close()
        raise ValueError('The document expands beyond the import limit.')
    return z

def xlsx_rows(data):
    with safe_zip(data) as z:
        sheets = sorted(n for n in z.namelist() if re.fullmatch(r'xl/worksheets/sheet\d+\.xml', n))
        if not sheets: raise ValueError('No spreadsheet worksheet was found.')
        strings = []
        if 'xl/sharedStrings.xml' in z.namelist():
            shared = ET.fromstring(z.read('xl/sharedStrings.xml'))
            strings = [''.join(t.text or '' for t in item.findall('.//x:t', NS)) for item in shared.findall('x:si', NS)]
        root = ET.fromstring(z.read(sheets[0]))
        rows = []
        for row in root.findall('.//x:sheetData/x:row', NS):
            values = []
            for cell in row.findall('x:c', NS):
                address = cell.get('r', '')
                letters = re.match(r'([A-Z]+)', address)
                if not letters: continue
                index = 0
                for letter in letters.group(1): index = index * 26 + ord(letter) - 64
                index -= 1
                if index > 200: raise ValueError('The worksheet has too many columns.')
                while len(values) <= index: values.append('')
                raw = cell.findtext('x:v', default='', namespaces=NS)
                if cell.get('t') == 's': raw = strings[int(raw)] if raw.isdigit() and int(raw) < len(strings) else ''
                elif cell.get('t') == 'inlineStr': raw = ''.join(t.text or '' for t in cell.findall('.//x:t', NS))
                values[index] = raw
            rows.append(values)
            if len(rows) > MAX_ROWS + 1: raise ValueError('The document exceeds the 5,000-row import limit.')
        return rows

def extract(data, filename):
    if not data or len(data) > MAX_DOCUMENT_BYTES:
        raise ValueError('Choose a nonempty guest list up to 25 MiB.')
    extension = filename.rsplit('.', 1)[-1].lower()
    if extension in ('xlsx','xlsm','docx') and not zipfile.is_zipfile(io.BytesIO(data)):
        raise ValueError('Invalid Word or Excel file.')
    if extension == 'pdf' and not data.startswith(b'%PDF-'):
        raise ValueError('Invalid PDF file.')
    if extension in ('csv','tsv','txt','json') and b'\0' in data:
        raise ValueError('Please upload a UTF-8 text file.')
    if extension in ('xlsx', 'xlsm'):
        rows = xlsx_rows(data)
    elif extension in ('csv', 'tsv', 'txt'):
        text = data.decode('utf-8-sig')
        source = io.StringIO(text)
        del text
        reader = ([line] for line in source) if extension == 'txt' else csv.reader(source, delimiter='\t' if extension == 'tsv' else ',')
        try:
            rows = list(islice(reader, MAX_ROWS + 2))
        except csv.Error as exc:
            raise ValueError('Invalid CSV or TSV data. Check the field sizes and separators.') from exc
    elif extension == 'json':
        parsed = json.loads(data.decode('utf-8-sig'))
        if not isinstance(parsed, list) or any(not isinstance(item, (dict, str)) for item in parsed): raise ValueError('JSON must contain an array of guest objects or names.')
        if len(parsed) > MAX_ROWS: raise ValueError('The document exceeds the 5,000-row import limit.')
        if not parsed: return {'guests': [], 'unresolved': [], 'warnings': ['The file contains no rows.']}
        if all(isinstance(item, str) for item in parsed): rows = [[item] for item in parsed]
        elif all(isinstance(item, dict) for item in parsed):
            headers = list(dict.fromkeys(key for item in parsed for key in item))
            rows = [headers] + [[item.get(key, '') for key in headers] for item in parsed]
        else: raise ValueError('Use either guest objects or names, not a mixture.')
    elif extension == 'docx':
        with safe_zip(data) as z:
            root = ET.fromstring(z.read('word/document.xml'))
            rows = [[''.join(t.text or '' for t in p.findall('.//w:t', NS))] for p in root.findall('.//w:p', NS)]
    elif extension == 'pdf':
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(data))
        if len(reader.pages) > 100: raise ValueError('PDF exceeds the 100-page import limit.')
        rows = [[line] for page in reader.pages for line in (page.extract_text() or '').splitlines()]
    else:
        raise ValueError('This file type cannot yet be extracted. Use XLSX, XLSM, CSV, TSV, JSON, TXT, DOCX or a text-based PDF.')
    if len(rows) > MAX_ROWS + 1: raise ValueError('The document exceeds the 5,000-row import limit.')
    if not rows: return {'guests': [], 'unresolved': [], 'warnings': ['No readable rows were found.']}
    headers = [ALIASES.get(normalized(item)) for item in rows[0]]
    has_header = 'name' in headers or ('first' in headers and 'last' in headers)
    if not has_header and any(headers):
        return {'guests': [], 'unresolved': [{'row': 1, 'reason': 'A name column could not be identified.', 'values': rows[0]}], 'warnings': ['Add a Name column or provide one name per line.']}
    if not has_header and len(rows) > MAX_ROWS:
        raise ValueError('The document exceeds the 5,000-row import limit.')
    if not has_header and any(len(row) > 1 for row in rows):
        return {'guests': [], 'unresolved': [{'row': 1, 'reason': 'Column headings are required for multiple columns.', 'values': rows[0]}], 'warnings': []}
    guests, unresolved = [], []
    for n, row in enumerate(rows[1:] if has_header else rows, start=2 if has_header else 1):
        if not any(clean(v) for v in row): continue
        fields = {h: clean(row[i]) for i, h in enumerate(headers) if h and i < len(row)} if has_header else {'name': clean(row[0])}
        name = fields.get('name') or ' '.join(filter(None, [fields.get('first'), fields.get('last')]))
        if not name:
            unresolved.append({'row': n, 'reason': 'Missing guest name.', 'values': row}); continue
        raw_rsvp = fields.get('rsvp', '').lower()
        statuses = {'confirmed': 'confirmed', 'yes': 'confirmed', 'attending': 'confirmed', 'declined': 'declined', 'no': 'declined', 'pending': 'pending', 'awaiting reply': 'pending', '': 'pending'}
        if raw_rsvp not in statuses:
            unresolved.append({'row': n, 'reason': f"Unknown RSVP: {fields['rsvp']}", 'values': row}); continue
        flags = {}
        invalid_flag = None
        for flag in ('wheelchair', 'warmRequired'):
            value = clean(fields.get(flag)).lower()
            if value in ('yes', 'true', '1', 'required'): flags[flag] = True
            elif value in ('', 'no', 'false', '0', 'none'): flags[flag] = False
            else: invalid_flag = f'Unrecognized {flag} value: {value}'; break
        attendance = fields.get('attendance', '').lower()
        if attendance not in ('', 'present', 'absent', 'not arrived', 'yes', 'no'):
            invalid_flag = f'Unrecognized attendance value: {attendance}'
        if invalid_flag:
            unresolved.append({'row': n, 'reason': invalid_flag, 'values': row}); continue
        guests.append({'id': str(uuid.uuid4()), 'name': name, 'family': fields.get('family', ''), 'rsvp': statuses[raw_rsvp], 'meal': fields.get('meal', ''), 'dietary': fields.get('dietary', ''), 'wheelchair': flags['wheelchair'], 'warmRequired': flags['warmRequired'], 'present': attendance in ('present', 'yes'), 'sourceRow': n})
    warnings = ['Missing RSVP values are marked pending; review before seating.'] if any(g['rsvp'] == 'pending' for g in guests) else []
    if extension in ('pdf', 'docx'): warnings.append('Text was read as one name per line; review all extracted rows.')
    return {'guests': guests, 'unresolved': unresolved, 'warnings': warnings}
