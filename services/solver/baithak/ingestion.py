"""Bounded guest-list extraction. Source rows stay reviewable; no macros execute."""
import csv
from itertools import islice
from .limits import MAX_GUESTS, MAX_DOCUMENT_BYTES
import io
import json
import math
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
    'dietary': 'dietary', 'dietaryrequirements': 'dietary', 'dietaryinstructions': 'dietary',
    'wheelchair': 'wheelchair', 'wheelchairrequired': 'wheelchair', 'warm': 'warmRequired',
    'warmth': 'warmRequired', 'warmrequired': 'warmRequired', 'warmpreferred': 'warmPreferred',
    'highchair': 'highchair', 'highchairrequired': 'highchair', 'role': 'role', 'weddingrole': 'role',
    'type': 'type', 'guesttype': 'type', 'gender': 'gender', 'gendermarker': 'gender',
    'interests': 'interests', 'interesttags': 'interests', 'favourites': 'favorites', 'favorites': 'favorites',
    'notes': 'notes', 'plannernotes': 'notes', 'needs': 'needs', 'otherneeds': 'needs',
    'priority': 'priority', 'attendancestatus': 'attendance', 'rsvpstatus': 'rsvp'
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

def pdf_rows(data):
    """Keep the page and nonblank line even when a table repeats its headings."""
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError
    rows, locations = [], []
    delimiter = None
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise ValueError('Please provide a PDF without password protection.')
        if len(reader.pages) > 100:
            raise ValueError('PDF exceeds the 100-page import limit.')
        for page_no, page in enumerate(reader.pages, 1):
            if '/Contents' not in page:
                continue
            body = page.extract_text(extraction_mode='layout') or ''
            lines = (line.strip() for line in body.splitlines() if line.strip())
            for line_no, line in enumerate(lines, 1):
                if not rows:
                    for sep in ('|', ',', ';', '\t', 'spaces'):
                        fields = re.split(r' {2,}', line) if sep == 'spaces' else line.split(sep)
                        labels = {ALIASES.get(normalized(f)) for f in fields}
                        if len(fields) > 1 and ('name' in labels or {'first', 'last'} <= labels):
                            delimiter = sep
                            break
                if delimiter == 'spaces':
                    row = re.split(r' {2,}', line)
                elif delimiter:
                    row = next(csv.reader([line], delimiter=delimiter, skipinitialspace=True))
                else:
                    row = [line]
                if rows and line_no == 1 and row == rows[0] and (delimiter or normalized(line) == 'name'):
                    continue
                if delimiter and rows and len(row) != len(rows[0]):
                    raise ValueError(f'Check the columns on PDF page {page_no}, line {line_no}, or upload CSV.')
                rows.append(row)
                locations.append((page_no, line_no))
                if len(rows) > MAX_ROWS + 1:
                    raise ValueError('The document exceeds the 5,000-row import limit.')
    except (PdfReadError, csv.Error) as exc:
        raise ValueError('Please upload a readable text PDF or a CSV file.') from exc
    if not rows:
        raise ValueError('No text found in this PDF. Upload a text-based guest list or CSV.')
    return rows, locations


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
        rows, locations = pdf_rows(data)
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
    truncated = set()
    for n, row in enumerate(rows[1:] if has_header else rows, start=2 if has_header else 1):
        if not any(clean(v) for v in row): continue
        raw = {h: row[i] for i, h in enumerate(headers) if h and i < len(row)} if has_header else {'name': row[0]}
        fields = {key: clean(value) for key, value in raw.items()}
        name = fields.get('name') or ' '.join(filter(None, [fields.get('first'), fields.get('last')]))
        if not name:
            unresolved.append({'row': n, 'reason': 'Missing guest name.', 'values': row}); continue
        raw_rsvp = fields.get('rsvp', '').lower()
        statuses = {'confirmed': 'confirmed', 'yes': 'confirmed', 'attending': 'confirmed', 'declined': 'declined', 'no': 'declined', 'pending': 'pending', 'awaiting reply': 'pending', '': 'pending'}
        if raw_rsvp not in statuses:
            unresolved.append({'row': n, 'reason': f"Unknown RSVP: {fields['rsvp']}", 'values': row}); continue
        flags = {}
        invalid_flag = None
        for flag in ('wheelchair', 'warmRequired', 'warmPreferred', 'highchair'):
            value = clean(fields.get(flag)).lower()
            if value in ('yes', 'true', '1', 'required'): flags[flag] = True
            elif value in ('', 'no', 'false', '0', 'none'): flags[flag] = False
            else: invalid_flag = f'Unrecognized {flag} value: {value}'; break
        attendance = fields.get('attendance', '').lower()
        attendance = {'': 'expected', 'not arrived': 'expected', 'yes': 'present', 'no': 'absent',
                      'canceled': 'cancelled'}.get(attendance, attendance)
        if attendance not in ('expected', 'present', 'absent', 'cancelled'):
            invalid_flag = f'Unrecognized attendance value: {attendance}'
        rsvp = 'declined' if attendance == 'cancelled' else statuses[raw_rsvp]
        if attendance == 'present' and rsvp != 'confirmed':
            invalid_flag = 'Confirm the RSVP before marking this guest present.'
        details = {}
        for key in ('role', 'type', 'gender', 'notes', 'needs'):
            value = fields.get(key)
            if value:
                if len(value) > 2000:
                    truncated.add(key)
                details[key] = value[:2000]
        if fields.get('priority'):
            try:
                priority = float(fields['priority'])
                if not math.isfinite(priority):
                    raise ValueError
                details['priority'] = priority
            except ValueError:
                invalid_flag = 'Priority must be a number.'
        for key in ('interests', 'favorites'):
            if not fields.get(key):
                continue
            values = raw[key] if isinstance(raw[key], list) else re.split(r'[,;|\n]', fields[key])
            if len(values) > 100 or any(not isinstance(v, str) or len(v.strip()) > 200 for v in values):
                invalid_flag = f'Check {key}. Use up to 100 short text entries.'
                break
            details[key] = list(dict.fromkeys(v.strip() for v in values if v.strip()))
        if invalid_flag:
            unresolved.append({'row': n, 'reason': invalid_flag, 'values': row}); continue
        guests.append({'id': str(uuid.uuid4()), 'name': name, 'family': fields.get('family', ''),
                       'rsvp': rsvp, 'meal': fields.get('meal', ''), 'dietary': fields.get('dietary', ''),
                       'attendance': attendance, 'present': attendance == 'present',
                       'sourceRow': n, **flags, **details})
        if extension == 'pdf':
            guests[-1]['sourcePage'], guests[-1]['sourceRow'] = locations[n-1]
    warnings = ['Missing RSVP values are marked pending; review before seating.'] if any(g['rsvp'] == 'pending' for g in guests) else []
    if truncated:
        warnings.append('Text longer than 2,000 characters was shortened in ' + ', '.join(sorted(truncated)) + '.')
    if extension in ('pdf', 'docx') and len(rows[0]) == 1:
        warnings.append('Text was read as one name per line; review all extracted rows.')
    return {'guests': guests, 'unresolved': unresolved, 'warnings': warnings}
