// Writes the practice wedding's chart as XLSX, PDF, CSV and Markdown for qa/tests/test_exports.py.
import {writeFileSync} from 'node:fs';
import {practice} from '../../apps/web/components/operations.mjs';
import {chartDocument,encodeChart} from '../../apps/web/components/print-model.mjs';
const p=practice(); p.guests[0].name='=Jai (Mehta) \\ Ñandú — “quoted”'; p.guests[1].name='राज Ghosh';
const doc=chartDocument(p,true);
const out=process.argv[2];
writeFileSync(out+'.xlsx',encodeChart(doc,'xlsx'));
writeFileSync(out+'.csv',encodeChart(doc,'csv'));
writeFileSync(out+'.md',encodeChart(doc,'markdown'));
const pdf=encodeChart(doc,'pdf'); writeFileSync(out+'.pdf',pdf);
writeFileSync(out+'.json',JSON.stringify({replaced:pdf.replaced,pages:pdf.pages,guests:doc.guests.map(g=>[g.name,g.table,g.chair]),tables:doc.tables.map(t=>[t.name,t.members.map(g=>[g.chair,g.name])])}));
