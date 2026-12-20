"""Direct PDF and native XLSX, read back with independent readers (pypdf, zipfile and XML), and every
export channel compared with the others."""
import csv
import io
import json
import subprocess
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

import pytest
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[2]
NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
TRICKY = '=Jai (Mehta) \\ Ñandú — “quoted”'


@pytest.fixture(scope='module')
def files(tmp_path_factory):
    base = tmp_path_factory.mktemp('export') / 'chart'
    subprocess.run(['node', str(ROOT / 'qa' / 'scripts' / 'export-chart.mjs'), str(base)], check=True)
    return base, json.loads(Path(str(base) + '.json').read_text())


def cells(z, sheet):
    rows = []
    for row in ET.fromstring(z.read(f'xl/worksheets/{sheet}.xml')).findall('.//m:row', NS):
        values = []
        for c in row.findall('m:c', NS):
            v = c.find('m:v', NS)
            values.append(v.text if v is not None else ''.join(t.text or '' for t in c.iter(f'{{{NS["m"]}}}t')))
        rows.append(values)
    return rows


def test_the_workbook_is_a_valid_office_file_with_every_guest(files):
    base, meta = files
    z = zipfile.ZipFile(str(base) + '.xlsx')
    assert z.testzip() is None
    assert {'[Content_Types].xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml'} <= set(z.namelist())
    sheets = [s.get('name') for s in ET.fromstring(z.read('xl/workbook.xml')).findall('.//m:sheet', NS)]
    assert sheets == ['Guests', 'Tables']
    guests = cells(z, 'sheet1')
    assert guests[0][:3] == ['Status', 'Revision', 'Guest'] and len(guests) == len(meta['guests']) + 1 == 401
    assert [r[2] for r in guests[1:]] == [g[0] for g in meta['guests']]
    # A name that looks like a formula is stored as text, never evaluated.
    raw = z.read('xl/worksheets/sheet1.xml').decode()
    assert '<f>' not in raw and 't="inlineStr"' in raw and TRICKY in [r[2] for r in guests]
    seated = cells(z, 'sheet2')[1:]
    assert len(seated) == sum(len(m) for _, m in meta['tables']) == 397


def test_the_pdf_opens_and_lists_every_table_in_order(files):
    base, meta = files
    reader = PdfReader(str(base) + '.pdf', strict=True)  # strict: a bad cross-reference table fails here
    assert len(reader.pages) == meta['pages'] >= 2
    text = '\n'.join(page.extract_text() for page in reader.pages)
    lines = [line.strip() for line in text.splitlines()]
    expected = []
    for name, members in meta['tables']:
        if members:
            expected.append(f'{name} ({len(members)})')
            expected += [f'{chair}   {guest}'.replace('राज', '???') for chair, guest in members]
    position = 0
    for item in expected:  # every heading and seat appears, in chart order
        while position < len(lines) and not lines[position].startswith(item):
            position += 1
        assert position < len(lines), item
    assert TRICKY in text
    assert meta['replaced'] == 3  # राज cannot be drawn by the standard fonts, and the count says so


def test_every_channel_lists_the_same_seating(files):
    base, meta = files
    truth = {(guest, table, str(chair)) for guest, table, chair in meta['guests'] if table}
    rows = list(csv.reader(io.StringIO(Path(str(base) + '.csv').read_text(encoding='utf-8-sig'))))
    from_csv = {(r[2].replace("'=", '='), r[7], r[8]) for r in rows[1:] if r[7]}
    z = zipfile.ZipFile(str(base) + '.xlsx')
    from_xlsx = {(r[2], r[0], r[1]) for r in cells(z, 'sheet2')[1:]}
    markdown = Path(str(base) + '.md').read_text()
    assert from_csv == truth == from_xlsx
    assert all(f'## {table}' in markdown.replace('\\', '') for _, table, _ in truth)
