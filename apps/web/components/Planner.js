'use client';

import { apiFetch, drafts } from "./Session";
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { canAcceptProposal, requirementInputs } from './planner-logic.mjs';
import VoiceInput from './VoiceInput';
import { joinSpeech } from './speech.mjs';
import FloorPlan from './FloorPlan';

const STORE = 'baithak-planner-v1';
const DRAFT = 'baithak-requirements-draft-v1';
const API = process.env.NEXT_PUBLIC_SOLVER_URL || 'http://localhost:5000';
const useGemini = process.env.NEXT_PUBLIC_AI_PROVIDER === 'gemini';
const blank = () => ({ revision: 0, guests: [], tables: [], rules: [], approved: {}, approvedGuests: [], requirements: '', requirementsResolved: true });
const id = () => crypto.randomUUID();

function createScenario() {
  const tables = Array.from({ length: 40 }, (_, n) => ({ id: `t${n + 1}`, name: `Table ${n + 1}`, chairs: Array.from({ length: 10 }, (_, j) => ({ id: `t${n + 1}-c${j + 1}`, label: `${j + 1}`, warm: true, wheelchair: n === 7 && j === 8 })) }));
  const guests = [], approved = {};
  for (const table of tables) {
    const count = table.id === 't8' ? 8 : table.id === 't12' ? 9 : 10;
    table.chairs.slice(0, count).forEach((chair, index) => {
      const guestId = `g-${chair.id}`;
      guests.push({ id: guestId, name: table.id === 't8' && index === 7 ? 'Neha' : `Guest ${guests.length + 1}`, family: '', rsvp: 'confirmed', meal: index % 2 ? 'Vegetarian' : 'Jain', pin: table.id === 't8' && index < 7 ? chair.id : null });
      approved[guestId] = chair.id;
    });
  }
  const late = Array.from({ length: 3 }, (_, n) => ({ id: `late-${n}`, name: ['Asha Sharma', 'Dev Sharma', 'Ira Sharma'][n], family: 'Sharma', rsvp: 'pending', wheelchair: n === 0, warmRequired: n === 0, meal: 'Vegetarian' }));
  const approvedGuests = structuredClone(guests);
  const rules = [{ id: id(), type: 'together', guests: late.map(g => g.id) }];
  return { revision: 1, approvedRevision: 1, guests: [...guests, ...late], tables, rules, approved, approvedGuests, approvedTables: structuredClone(tables), approvedRules: structuredClone(rules), approvedChairTables: Object.fromEntries(tables.flatMap(t => t.chairs.map(c => [c.id, t.id]))), requirements: '', requirementsResolved: true, sample: true };
}

function chairLookup(plan) {
  const map = new Map();
  plan.tables.forEach(t => t.chairs.forEach(c => map.set(c.id, { table: t, chair: c })));
  return map;
}
export default function Planner() {
  const [plan, setPlan] = useState(blank);
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState('overview');
  const [voiceLanguage, setVoiceLanguage] = useState('en-IN');
  const [savedInstructions, setSavedInstructions] = useState('');
  const [search, setSearch] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [proposal, setProposal] = useState(null);
  const [importPreview, setImportPreview] = useState(null);
  const [guestName, setGuestName] = useState('');
  const [tableCount, setTableCount] = useState(1);
  const [chairCount, setChairCount] = useState(10);
  const [accessibleCount, setAccessibleCount] = useState(0);
  const [warmTables, setWarmTables] = useState(false);
  const [ruleType, setRuleType] = useState('apart');
  const [selectedGuests, setSelectedGuests] = useState([]);
  const [ruleTable, setRuleTable] = useState('');
  const [social, setSocial] = useState(null);
  const [audit, setAudit] = useState(null);
  const [interpretation, setInterpretation] = useState(null);
  const [aiProgress, setAiProgress] = useState('');
  const [interestGuest, setInterestGuest] = useState('');
  const [interestText, setInterestText] = useState('');
  const [preferenceGuest, setPreferenceGuest] = useState('');
  const [preferredNeighbor, setPreferredNeighbor] = useState('');
  const [preferenceValue, setPreferenceValue] = useState('1');
  const [heaterTable, setHeaterTable] = useState('');
  const [spareConfirmed, setSpareConfirmed] = useState(false);
  const [venueOptions, setVenueOptions] = useState(null);
  const latest = useRef(plan);
  useEffect(() => {
    try { const saved = JSON.parse(drafts.getItem(STORE) || 'null'); if (saved?.guests && saved?.tables) setPlan(saved); } catch { /* start empty */ }
    try {
      const draft = JSON.parse(drafts.getItem(DRAFT) || 'null');
      if (draft?.voiceLanguage) setVoiceLanguage(draft.voiceLanguage);
      if (draft?.requirements?.trim()) setSavedInstructions(draft.requirements);
    } catch { /* Keep existing planner text. */ }
    setReady(true);
  }, []);
  useEffect(() => {
    latest.current = plan;
    if (ready) { try { drafts.setItem(STORE, JSON.stringify(plan)); } catch { setMessage('Could not save this draft in your browser.'); } }
  }, [plan, ready]);
  function edit(fn, keepResolved = false) { setPlan(current => { const next = structuredClone(current); fn(next); if (!keepResolved && current.requirementsResolved && next.requirementsResolved && next.requirements.trim() && requirementInputs(current) !== requirementInputs(next)) next.requirementsResolved = false; next.revision++; latest.current = next; return next; }); setMessage(''); }
  const lookup = chairLookup(plan);
  const approvedLookup = chairLookup({ tables: plan.approvedTables || plan.tables });
  const confirmed = plan.guests.filter(g => g.rsvp === 'confirmed');
  const seated = confirmed.filter(g => approvedLookup.has(plan.approved[g.id]));
  function location(chairId, approved = false) { const result = (approved ? approvedLookup : lookup).get(chairId); return result ? `${result.table.name} · chair ${result.chair.label}` : 'Waiting'; }
  function changeGuest(guestId, patch) {
    const guest = plan.guests.find(g => g.id === guestId);
    if (guest?.pin && patch.rsvp && patch.rsvp !== 'confirmed' && !window.confirm(`Release ${guest.name}'s pinned chair?`)) return;
    edit(p => { const g = p.guests.find(item => item.id === guestId); Object.assign(g, patch); if (patch.rsvp && patch.rsvp !== 'confirmed') g.pin = null; });
  }
  function makeTables(event) {
    event.preventDefault();
    const count = Number(tableCount), size = Number(chairCount), accessible = Number(accessibleCount);
    if (!Number.isInteger(count) || count < 1 || count > 100 || !Number.isInteger(size) || size < 1 || size > 30 || !Number.isInteger(accessible) || accessible < 0 || accessible > size) { setMessage('Check the table count, chair count and accessible-chair count.'); return; }
    edit(p => { for (let n = 0; n < count; n++) { const tableId = id(); p.tables.push({ id: tableId, name: `Table ${p.tables.length + 1}`, chairs: Array.from({ length: size }, (_, j) => ({ id: id(), label: `${j + 1}`, warm: warmTables, wheelchair: j < accessible })) }); } });
  }
  function updateChair(tableId, chairId, prop, value) { edit(p => { p.tables.find(t => t.id === tableId).chairs.find(c => c.id === chairId)[prop] = value; }); }
  function removeTable(tableId) {
    const table = plan.tables.find(t => t.id === tableId);
    if (plan.guests.some(g => g.pin && table.chairs.some(c => c.id === g.pin))) { setMessage('Unpin guests at this table before deleting it.'); return; }
    if (!window.confirm(`Delete ${table.name} from the draft? The approved revision will remain available.`)) return;
    edit(p => { p.tables = p.tables.filter(t => t.id !== tableId); });
  }
  function addRule(event) {
    event.preventDefault();
    if ((ruleType === 'apart' && selectedGuests.length !== 2) || (ruleType === 'together' && selectedGuests.length < 2) || (ruleType === 'fixed_table' && (!selectedGuests.length || !ruleTable))) { setMessage('Select exactly two guests for apart, at least two for together, or guests and a table for a fixed-table rule.'); return; }
    edit(p => p.rules.push({ id: id(), type: ruleType, guests: selectedGuests, ...(ruleType === 'fixed_table' ? { tableId: ruleTable } : {}) }));
    setSelectedGuests([]); setMessage('Rule added.');
  }
  async function previewImport() {
    let draft;
    try { draft = JSON.parse(drafts.getItem(DRAFT) || 'null'); } catch { /* ignore */ }
    if (!draft?.document?.key) { setMessage('Upload a guest list first.'); return; }
    setLoading(true); setMessage('');
    try {
      const response = await apiFetch(`${API}/api/import`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: draft.document.key }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Import failed.');
      setImportPreview(data);
      setMessage('Review the extracted rows before adding them.');
    } catch (error) { setMessage(error instanceof TypeError ? 'Cannot reach the solver and import service on port 5000.' : error.message); }
    finally { setLoading(false); }
  }
  function acceptImport() {
    edit(p => {
      p.guests.push(...importPreview.guests); p.importIssues = importPreview.unresolved;
      try { const draft = JSON.parse(drafts.getItem(DRAFT) || 'null'); if (draft?.requirements && !p.requirements?.trim()) { p.requirements = draft.requirements; p.requirementsResolved = false; } } catch { /* no requirements */ }
    });
    setImportPreview(null); setMessage('Valid guests added. Review pending rows and RSVP statuses.');
  }
  async function runSolver() {
    if (plan.requirements.trim() && !plan.requirementsResolved) { setTab('rules'); setMessage('Review your instruction and represent it with rules and guest needs before marking it resolved.'); return; }
    setLoading(true); setMessage(''); setProposal(null);
    const revision = plan.revision;
    try {
      const response = await apiFetch(`${API}/api/solve`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(plan) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Solver request failed.');
      if (!result.assignments) { setMessage(`${result.status}: ${(result.messages || []).join(' ')}`); return; }
      setProposal({ ...result, baseRevision: revision });
      setTab('review');
    } catch (error) { setMessage(error instanceof TypeError ? 'Cannot reach the solver service on port 5000.' : error.message); }
    finally { setLoading(false); }
  }
  async function analyzeSocial() {
    if (!Object.keys(plan.approved).length) { setMessage('Approve a seating plan before analyzing table fit.'); return; }
    setLoading(true); setMessage('');
    try {
      const response = await apiFetch(`${API}/api/social`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ ...plan, guests: plan.approvedGuests, tables: plan.approvedTables || plan.tables }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Could not analyze social fit.');
      setSocial({ ...result, approvedRevision: plan.approvedRevision });
    } catch (error) { setMessage(error instanceof TypeError ? 'Cannot reach the solver service on port 5000.' : error.message); }
    finally { setLoading(false); }
  }
  async function interpretRequirements() {
    if (!plan.requirements.trim()) { setMessage('Enter an instruction before requesting an interpretation.'); return; }
    setLoading(true); setMessage('');
    try {
      async function request(payload) {
        const response = await apiFetch(`${API}/api/interpret`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) });
        if (response.status >= 500) throw new Error('AI interpretation is unavailable. Add seating rules manually to continue.');
        const body = await response.json();
        if (!response.ok) throw new Error(body.message || body.error || 'The assistant is unavailable.');
        return body;
      }
      const config = process.env.NEXT_PUBLIC_COGNITO_ISSUER
        ? await request({ action: 'config' })
        : { provider: useGemini ? 'gemini' : 'bedrock', models: [] };
      const provider = config.provider === 'gemini' ? 'Google Gemini' : 'Amazon Bedrock';
      const detail = config.models.length ? ' (' + config.models.join(', fallback ') + ')' : '';
      if (!window.confirm(`Send these instructions, guest names, families, table names and IDs to ${provider}${detail} for suggestions?`)) return;
      setInterpretation(null);
      setAiProgress('Preparing suggestions…');
      let result = await request({
        requirements: plan.requirements,
        guests: plan.guests.map(({ id, name, family }) => ({ id, name, family })),
        tables: plan.tables.map(({ id, name }) => ({ id, name })),
        interpretationProvider: config.provider
      });
      const deadline = Date.now() + 150000;
      let delay = 2000;
      while (result.job) {
        if (Date.now() > deadline) throw new Error('Suggestions timed out. Please try again.');
        setAiProgress('Reviewing seating instructions. This may take up to two minutes…');
        await new Promise(resolve => setTimeout(resolve, delay));
        delay = Math.min(delay + 1000, 6000);
        result = await request({ action: 'poll', job: result.job });
      }
      setInterpretation({ ...result, baseRevision: plan.revision });
    } catch (error) { setMessage(error instanceof TypeError ? 'Cannot reach the interpretation service.' : error.message); }
    finally { setAiProgress(''); setLoading(false); }
  }
  async function compareHeaterOptions() {
    const table = plan.tables.find(t => t.id === heaterTable);
    if (!table) { setMessage('Select the affected table.'); return; }
    if (!Object.keys(plan.approved).length) { setMessage('Approve a seating chart before comparing a venue change.'); return; }
    if (plan.requirements.trim() && !plan.requirementsResolved) { setMessage('Resolve your seating instructions before comparing venue options.'); return; }
    const failed = table.chairs.map(c => ({ chairId:c.id, warm:false }));
    const options = [{label:`Heater fails at ${table.name}`, chairOverrides:failed, resources:'No replacement heater'}];
    if (spareConfirmed) options.push({label:`Confirmed spare heater at ${table.name}`, chairOverrides:table.chairs.map(c=>({chairId:c.id,warm:!!c.warm})), resources:'One planner-confirmed spare heater'});
    setLoading(true); setMessage(''); setVenueOptions(null);
    try {
      const response = await apiFetch(`${API}/api/venue-options`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({plan, options})});
      const result = await response.json(); if(!response.ok) throw Error(result.error || 'Could not compare venue options.');
      setVenueOptions({ baseRevision:plan.revision, options:result.options });
    } catch(error) { setMessage(error instanceof TypeError ? 'Cannot reach the solver service on port 5000.' : error.message); }
    finally { setLoading(false); }
  }
  function applyInterpretation() {
    if (!interpretation || latest.current.revision !== interpretation.baseRevision) { setMessage('The draft changed. Request a new interpretation.'); return; }
    edit(p => {
      for (const rule of interpretation.rules) p.rules.push({ ...rule, id:id() });
      for (const need of interpretation.guestNeeds) {
        const guest = p.guests.find(g => g.id === need.guestId);
        if (guest) for (const key of ['warmRequired','wheelchair']) if (typeof need[key] === 'boolean') guest[key] = need[key];
      }
      p.requirementsResolved = false;
    });
    setInterpretation(null);
    setMessage('Suggestions added to the draft. Resolve any remaining instructions and confirm the rule ledger before solving.');
  }
  async function auditNeighbors() {
    if (!Object.keys(plan.approved).length) { setMessage('Approve a seating plan before auditing neighbors.'); return; }
    setLoading(true); setMessage('');
    try {
      const response = await apiFetch(`${API}/api/neighbor-audit`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ ...plan, guests: plan.approvedGuests, tables: plan.approvedTables || plan.tables, rules: plan.approvedRules || plan.rules, neighborPreferences: plan.approvedNeighborPreferences || [] }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Could not audit neighbors.');
      setAudit({ ...result, approvedRevision: plan.approvedRevision });
    } catch (error) { setMessage(error instanceof TypeError ? 'Cannot reach the solver service on port 5000.' : error.message); }
    finally { setLoading(false); }
  }
  function approve() {
    if (!canAcceptProposal(latest.current, proposal)) { setMessage('The draft changed while this proposal was open. Generate a fresh proposal.'); return; }
    edit(p => { for (const change of proposal.chairOverrides || []) for (const table of p.tables) { const chair = table.chairs.find(c => c.id === change.chairId); if (chair) chair.warm = change.warm; } p.approved = proposal.assignments; p.approvedGuests = structuredClone(p.guests); p.approvedTables = structuredClone(p.tables); p.approvedRules = structuredClone(p.rules); p.approvedNeighborPreferences = structuredClone(p.neighborPreferences || []); p.approvedChairTables = Object.fromEntries(p.tables.flatMap(t => t.chairs.map(c => [c.id, t.id]))); p.approvedRevision = p.revision + 1; }, true);
    setProposal(null); setTab('overview'); setMessage('Seating approved. The approved chart and meal report now use the new revision.');
  }
  function finalize() {
    if (!plan.approvedRevision || plan.revision !== plan.approvedRevision || (plan.requirements.trim() && !plan.requirementsResolved) || plan.importIssues?.length || seated.length !== confirmed.length || !confirmed.length) {
      setMessage('Resolve imported rows and instructions, then approve a complete and valid draft before finalizing.'); return;
    }
    if (!window.confirm(`Finalize approved revision ${plan.approvedRevision}? Further changes will be made in a new draft.`)) return;
    edit(p => { p.finalizedRevision = p.approvedRevision; });
    setMessage('The approved revision is finalized. Further changes are made in the draft.');
  }
  const changes = proposal ? plan.guests.filter(g => proposal.assignments[g.id] && proposal.assignments[g.id] !== plan.approved[g.id]) : [];
  const departures = proposal ? plan.approvedGuests.filter(g => plan.approved[g.id] && !proposal.assignments[g.id]) : [];
  const mealChanges = proposal ? plan.guests.map(g => ({ guest:g, before:plan.approvedGuests.find(old => old.id === g.id) })).filter(({guest,before}) => before && proposal.assignments[guest.id] && ((before.meal || '') !== (guest.meal || '') || (before.dietary || '') !== (guest.dietary || ''))) : [];
  const mealCounts = {};
  const tableMeals = {};
  plan.approvedGuests.filter(g => plan.approved[g.id] && g.rsvp === 'confirmed').forEach(g => { const meal = g.meal || 'Not specified'; mealCounts[meal] = (mealCounts[meal] || 0) + 1; const table = approvedLookup.get(plan.approved[g.id])?.table.name; if (table) { tableMeals[table] ||= {}; tableMeals[table][meal] = (tableMeals[table][meal] || 0) + 1; } });
  function exportStaffCSV() {
    const rows = [['Revision','Guest','RSVP','Table','Chair','Meal','Dietary instructions'], ...plan.approvedGuests.filter(g => plan.approved[g.id]).map(g => { const seat = approvedLookup.get(plan.approved[g.id]); return [plan.approvedRevision||'',g.name,g.rsvp,seat?.table.name||'',seat?.chair.label||'',g.meal||'',g.dietary||'']; })];
    const cell = value => { let text = String(value ?? ''); if (/^[\t\r\n ]*[=+\-@]/.test(text)) text = "'" + text; return '"' + text.replaceAll('"','""') + '"'; };
    const blob = new Blob([rows.map(row => row.map(cell).join(',')).join('\r\n')], {type:'text/csv;charset=utf-8'});
    const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = `baithak-staff-revision-${plan.approvedRevision || 'unknown'}.csv`; link.click(); setTimeout(() => URL.revokeObjectURL(url),1000);
  }
  if (!ready) return <main className="planner-loading">Loading your local plan…</main>;
  return <main className="planner"><header className="planner-header"><Link href="/" className="planner-logo">✳ <b>बैठक</b> <small>BAITHAK</small></Link><span className="planner-local">● &nbsp; Local draft · revision {plan.revision}</span><Link href="/plan" className="planner-link">Upload or dictate ↗</Link></header><div className="planner-layout"><aside className="planner-sidebar"><p>YOUR PLANNING SPACE</p>{[['overview','Overview'],['guests','Guests'],['tables','Tables & chairs'],['floor','Floor plan'],['rules','Requirements'],['social','Social fit'],['review','Review proposal']].map(([key,label]) => <button key={key} className={tab===key?'selected':''} onClick={() => setTab(key)}>{label}</button>)}<div className="planner-sidebar-note">Thoughtful seating starts with the people you love.</div></aside><section className="planner-main"><div className="planner-title"><div><span className="planner-kicker">YOUR WEDDING, YOUR WAY</span><h1>{({overview:'Your seating plan',guests:'Your guest list',tables:'Tables & chairs',floor:'Venue floor plan',rules:'Seating requirements',social:'Social fit',review:'Review your proposal'})[tab]}</h1><p>Build a plan, review every change, and approve when it feels right.</p></div><button className="planner-primary" onClick={runSolver} disabled={loading}>{loading?'Working…':Object.keys(plan.approved).length?'Find a repair':'Generate seating'} <span>↗</span></button></div>
    {message && <div className="planner-message" role="status">{message}</div>}
    {tab==='overview' && <><div className="planner-stats">{[['Confirmed',confirmed.length],['Seated',seated.length],['Waiting',confirmed.length-seated.length],['Chairs',plan.tables.reduce((n,t)=>n+t.chairs.length,0)]].map(([label,value])=><div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div><div className="planner-panel planner-intro"><div><h2>A seat for every story.</h2><p>Start with your guest list and tables. Mark warm and wheelchair-suitable chairs, then add the rules that matter.</p><div className="planner-actions"><button className="planner-secondary" onClick={previewImport} disabled={loading}>Preview uploaded guest list</button><button className="planner-secondary" onClick={() => { if (window.confirm('Replace this local draft with the 400-guest practice scenario?')) { setPlan(createScenario()); setProposal(null); setMessage('Practice scenario loaded. Confirm the Sharma family to test a repair.'); } }}>Load 400-guest practice</button></div>{plan.sample && <div className="sample-box"><strong>Practice: a family arrives late</strong><p>397 guests are already seated. Three Sharma family members need to sit together; Asha needs the only warm wheelchair position.</p><button className="planner-primary" onClick={() => { edit(p => p.guests.filter(g => g.id.startsWith('late-')).forEach(g => { g.rsvp = 'confirmed'; })); setMessage('The family has confirmed. Find a repair to review the changes.'); }}>Confirm family of three</button></div>}</div><div className="planner-ornament">✳</div></div><div className="planner-panel"><h2>Approved kitchen summary</h2><p className="muted">Calculated from the last approved guest snapshot.</p>{Object.keys(mealCounts).length ? Object.entries(mealCounts).map(([meal,count])=><div className="planner-line" key={meal}><span>{meal}</span><strong>{count}</strong></div>) : <p className="muted">Approve a seating plan to see meal counts.</p>}</div></>}
    {tab==='overview' && <div className="planner-panel"><div className="planner-actions"><h2>Venue handoff</h2><button className="planner-secondary" onClick={exportStaffCSV} disabled={!Object.keys(plan.approved).length}>Download staff CSV</button><button className="planner-secondary" onClick={finalize} disabled={!plan.approvedRevision || plan.revision!==plan.approvedRevision || !!plan.importIssues?.length || seated.length!==confirmed.length}>Finalize approved plan</button></div><p className="muted">Approved revision {plan.approvedRevision || '—'}{plan.finalizedRevision===plan.approvedRevision?' · Final':''} · Current draft attendance: {confirmed.filter(g=>g.present).length} confirmed guests checked in. Changing attendance does not release a chair.</p>{Object.entries(tableMeals).map(([table,meals])=><div className="planner-line" key={table}><strong>{table}</strong><span>{Object.entries(meals).map(([meal,count])=>`${meal}: ${count}`).join(' · ')}</span></div>)}</div>}
    {tab==='overview' && <div className="planner-panel"><h2>Compare a heater failure</h2><p className="muted">Select the table that loses warmth. Only include a spare heater if the venue confirms it restores the same previously warm chairs.</p><div className="planner-actions"><label>Affected table<select value={heaterTable} onChange={e=>{setHeaterTable(e.target.value);setVenueOptions(null);}}><option value="">Choose a table</option>{plan.tables.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label><label><span><input type="checkbox" checked={spareConfirmed} onChange={e=>{setSpareConfirmed(e.target.checked);setVenueOptions(null);}}/> Spare heater and resulting warmth confirmed by the venue</span></label><button className="planner-secondary" onClick={compareHeaterOptions} disabled={loading}>Compare options</button></div>{venueOptions&&<><p className="muted">Options are ranked by actual table moves, then chair changes. A feasible result is not necessarily a proven minimum.</p>{venueOptions.baseRevision!==plan.revision&&<p className="planner-error">The draft changed. Compare again.</p>}{venueOptions.options.map((option,i)=><div className="planner-line" key={i}><div><strong>{option.label}</strong><small>{option.resources} · {option.assignments?`${option.tableMoves} table moves, ${option.chairMoves} chair changes · ${option.status}`:`${option.status}: ${(option.messages||[]).join(' ')}`}</small></div><button className="planner-link-button" disabled={!option.assignments||venueOptions.baseRevision!==plan.revision} onClick={()=>{setProposal({...option,baseRevision:venueOptions.baseRevision});setTab('review');}}>Review</button></div>)}</>}</div>}
    {tab==='floor' && <FloorPlan plan={plan} edit={edit} />}
    {tab==='guests' && <div className="planner-panel"><div className="planner-actions"><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search guests" aria-label="Search guests"/><button className="planner-secondary" onClick={previewImport} disabled={loading}>Preview uploaded list</button><button className="planner-secondary" onClick={()=>{if(window.confirm("Mark all pending guests as confirmed?"))edit(p=>p.guests.filter(g=>g.rsvp==="pending").forEach(g=>{g.rsvp="confirmed";}));}}>Confirm all pending</button></div><form className="planner-actions" onSubmit={e=>{e.preventDefault();if(!guestName.trim())return;edit(p=>p.guests.push({id:id(),name:guestName.trim(),rsvp:'confirmed',family:'',meal:''}));setGuestName('');}}><input placeholder="Guest name" value={guestName} onChange={e=>setGuestName(e.target.value)} required/><button className="planner-secondary">Add guest</button></form>{plan.importIssues?.length > 0 && <details className="planner-error"><summary>{plan.importIssues.length} unresolved import rows</summary>{plan.importIssues.map(row=><p key={row.row}>Row {row.row}: {row.reason} — {row.values?.join(' · ')} <button className="planner-link-button" onClick={()=>{if(window.confirm("Have you corrected or deliberately excluded this row?"))edit(p=>{p.importIssues=p.importIssues.filter(item=>item.row!==row.row);});}}>Mark resolved</button></p>)}</details>}<div className="planner-scroll"><table className="planner-table"><thead><tr><th>Guest</th><th>RSVP</th><th>Needs</th><th>Meal</th><th>Present</th><th>Approved seat</th><th>Pin</th></tr></thead><tbody>{plan.guests.filter(g=>`${g.name} ${g.family||''}`.toLowerCase().includes(search.toLowerCase())).map(g=><tr key={g.id}><td><strong>{g.name}</strong><small>{g.family} · {g.id.slice(0,8)}</small></td><td><select value={g.rsvp} onChange={e=>changeGuest(g.id,{rsvp:e.target.value})}><option value="confirmed">Confirmed</option><option value="pending">Pending</option><option value="declined">Declined</option></select></td><td><label><input type="checkbox" checked={!!g.warmRequired} onChange={e=>changeGuest(g.id,{warmRequired:e.target.checked})}/> Warm</label><label><input type="checkbox" checked={!!g.wheelchair} onChange={e=>changeGuest(g.id,{wheelchair:e.target.checked})}/> Wheelchair</label></td><td><input aria-label={`Meal for ${g.name}`} value={g.meal||''} onChange={e=>changeGuest(g.id,{meal:e.target.value})}/></td><td><input type="checkbox" aria-label={`Mark ${g.name} present`} checked={!!g.present} onChange={e=>changeGuest(g.id,{present:e.target.checked})}/></td><td>{location(plan.approved[g.id], true)}</td><td><button className="planner-link-button" disabled={!lookup.has(plan.approved[g.id]) || g.rsvp !== 'confirmed'} onClick={()=>changeGuest(g.id,{pin:g.pin?null:plan.approved[g.id]})}>{g.pin?'Unpin':'Pin'}</button></td></tr>)}</tbody></table></div></div>}
    {tab==='tables' && <><div className="planner-panel"><h2>Add tables</h2><p className="muted">Mark suitability for each chair after the venue confirms it.</p><form className="planner-actions" onSubmit={makeTables}><label>Tables<input type="number" min="1" max="100" value={tableCount} onChange={e=>setTableCount(e.target.value)}/></label><label>Chairs per table<input type="number" min="1" max="30" value={chairCount} onChange={e=>setChairCount(e.target.value)}/></label><label>Wheelchair chairs per table<input type="number" min="0" max="30" value={accessibleCount} onChange={e=>setAccessibleCount(e.target.value)}/></label><label><span><input type="checkbox" checked={warmTables} onChange={e=>setWarmTables(e.target.checked)}/> All chairs confirmed warm</span></label><button className="planner-secondary">Add tables</button></form></div><div className="planner-tables">{plan.tables.map(t=><div className="planner-panel table-card" key={t.id}><div className="planner-line"><h3>{t.name}</h3><button className="planner-link-button" onClick={()=>removeTable(t.id)}>Delete</button></div><p className="muted">{t.chairs.length} chairs · {t.chairs.filter(c=>c.wheelchair).length} accessible</p>{t.chairs.map(c=><div className="planner-chair" key={c.id}><span>Chair {c.label}</span><label><input type="checkbox" checked={!!c.warm} onChange={e=>updateChair(t.id,c.id,'warm',e.target.checked)}/> Warm</label><label><input type="checkbox" checked={!!c.wheelchair} onChange={e=>updateChair(t.id,c.id,'wheelchair',e.target.checked)}/> ♿</label></div>)}</div>)}</div></>}
    {tab==='rules' && <><div className="planner-panel"><h2>Original instructions</h2>
      {savedInstructions && !(plan.requirements || '').includes(savedInstructions) && <div>
        <p>{savedInstructions}</p>
        <button type="button" className="planner-secondary" onClick={() => edit(p => {
          p.requirements = joinSpeech(p.requirements, savedInstructions); p.requirementsResolved = false;
        })}>Append saved seating instructions</button>
      </div>}<p className="muted">Add the corresponding guest needs and rules below. The solver will not interpret this text automatically.</p><textarea value={plan.requirements} onChange={e=>edit(p=>{p.requirements=e.target.value;p.requirementsResolved=false;})} placeholder="Enter or paste seating instructions" rows="4"/>
      <VoiceInput language={voiceLanguage} onLanguage={setVoiceLanguage} onText={text => edit(p => {
        p.requirements = joinSpeech(p.requirements, text); p.requirementsResolved = false;
      })} /><label className="resolve-label"><input type="checkbox" checked={plan.requirementsResolved} onChange={e=>edit(p=>{p.requirementsResolved=e.target.checked;})}/> I have represented every instruction with the guest needs and rules below.</label></div><div className="planner-panel"><h2>Add a required rule</h2><form onSubmit={addRule} className="rule-form"><label>Rule type<select value={ruleType} onChange={e=>setRuleType(e.target.value)}><option value="apart">Keep apart</option><option value="together">Keep together</option><option value="fixed_table">Fixed table</option></select></label><label>Guests <small>Hold Ctrl or Command to select multiple people.</small><select multiple size="7" value={selectedGuests} onChange={e=>setSelectedGuests(Array.from(e.target.selectedOptions,o=>o.value))}>{plan.guests.map(g=><option key={g.id} value={g.id}>{g.name}{g.family?` · ${g.family}`:''} · {g.id.slice(0,8)}</option>)}</select></label>{ruleType==='fixed_table'&&<label>Table<select value={ruleTable} onChange={e=>setRuleTable(e.target.value)}><option value="">Choose a table</option>{plan.tables.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}<button className="planner-secondary">Add required rule</button></form>{plan.rules.map(rule=><div className="planner-line" key={rule.id}><span><strong>{rule.type.replace('_',' ')}:</strong> {rule.guests.map(gid=>plan.guests.find(g=>g.id===gid)?.name||'Unknown').join(', ')} {rule.tableId ? `· ${plan.tables.find(t=>t.id===rule.tableId)?.name||'Missing table'}`:''}</span><button className="planner-link-button" onClick={()=>edit(p=>{p.rules=p.rules.filter(r=>r.id!==rule.id);})}>Remove</button></div>)}</div></>}
    {tab==='rules' && <div className="planner-panel"><h2>Interpret seating instructions</h2><p className="muted">This optional action sends the instruction, guest names, family names and table names to the selected model. Nothing is applied until you review it. If AI is unavailable, add rules manually above.</p><button className="planner-secondary" onClick={interpretRequirements} disabled={loading}>Propose interpretations</button><p role="status">{aiProgress}</p>{interpretation && <div className="proposal-summary"><h3>Review before applying</h3>{interpretation.model && <p>Model used ? {interpretation.model}{interpretation.fallbackUsed && " (fallback)"}</p>}{interpretation.baseRevision!==plan.revision&&<p className="planner-error">This interpretation is stale. Request a fresh one.</p>}{interpretation.rules.map((r,i)=><div className="planner-line" key={i}><span>{r.type}: {r.guests.map(gid=>{const g=plan.guests.find(g=>g.id===gid);return g?`${g.name} (${gid.slice(0,8)})`:gid;}).join(', ')} {r.tableId?` · ${plan.tables.find(t=>t.id===r.tableId)?.name||r.tableId}`:''}</span></div>)}{interpretation.guestNeeds.map((need,i)=><div className="planner-line" key={i}><span>{plan.guests.find(g=>g.id===need.guestId)?.name} ({need.guestId.slice(0,8)})</span><span>{['warmRequired','wheelchair'].filter(k=>typeof need[k]==='boolean').map(k=>`${k}: ${need[k]?'required':'not required'}`).join(' · ')}</span></div>)}{interpretation.unresolved.map((item,i)=><p className="planner-error" key={i}>{item}</p>)}{!interpretation.rules.length&&!interpretation.guestNeeds.length&&<p className="muted">No supported changes were proposed.</p>}<button className="planner-primary" onClick={applyInterpretation} disabled={interpretation.baseRevision!==plan.revision || (!interpretation.rules.length&&!interpretation.guestNeeds.length)}>Apply reviewed suggestions</button></div>}</div>}
    {tab==='social' && <><div className="planner-panel"><h2>Shared interests</h2><p className="muted">Enter actual interests as comma-separated tags. Missing interests remain unknown; the score does not infer friendships. Approve your draft to include updated interests in the report.</p><form className="rule-form" onSubmit={e=>{e.preventDefault();if(!interestGuest)return;edit(p=>{p.guests.find(g=>g.id===interestGuest).interests=interestText.split(',').map(x=>x.trim()).filter(Boolean);});setMessage('Interests saved to the draft. Approve a plan to update the report.');}}><label>Guest<select value={interestGuest} onChange={e=>{setInterestGuest(e.target.value);setInterestText((plan.guests.find(g=>g.id===e.target.value)?.interests||[]).join(', '));}}><option value="">Choose a guest</option>{plan.guests.map(g=><option key={g.id} value={g.id}>{g.name} · {g.id.slice(0,8)}</option>)}</select></label><label>Interest tags<input value={interestText} onChange={e=>setInterestText(e.target.value)} placeholder="Cricket, music, films"/></label><button className="planner-secondary">Save interests</button></form><button className="planner-primary" onClick={analyzeSocial} disabled={loading}>Analyze approved seating</button></div>{social && <div className="planner-panel"><h2>Fit from available evidence</h2><p className="muted">Profile coverage: {Math.round(social.profileCoverage*100)}% · Social score: {social.socialScore == null ? 'Unknown' : social.socialScore.toFixed(2)} · No random baseline calculated.</p>{social.approvedRevision!==plan.approvedRevision&&<p className="planner-error">The approved seating changed; analyze again.</p>}<div className="planner-scroll">{Object.entries(social.guestFit).filter(([,fit])=>fit.status==='possible_match_elsewhere'||fit.status==='no_qualifying_match_in_data').map(([gid,fit])=><div className="planner-line" key={gid}><span>{plan.approvedGuests.find(g=>g.id===gid)?.name||gid}</span><span>{fit.status==='possible_match_elsewhere'?'Possible match elsewhere':'No qualifying match in available data'}</span></div>)}</div><p className="muted">Guests without enough interest data are not labeled isolated.</p></div>}</>}
    {tab==='social' && <div className="planner-panel"><h2>Neighbor preferences</h2><p className="muted">Preferences are directional. Approve your draft before auditing legal chair swaps.</p><form className="rule-form" onSubmit={e=>{e.preventDefault();if(!preferenceGuest||!preferredNeighbor||preferenceGuest===preferredNeighbor||!Number.isFinite(Number(preferenceValue)))return;edit(p=>{p.neighborPreferences=(p.neighborPreferences||[]).filter(v=>v.guestId!==preferenceGuest||v.neighborGuestId!==preferredNeighbor);p.neighborPreferences.push({guestId:preferenceGuest,neighborGuestId:preferredNeighbor,value:Number(preferenceValue)});});setMessage('Preference saved in the draft.');}}><label>Guest<select value={preferenceGuest} onChange={e=>setPreferenceGuest(e.target.value)} required><option value="">Choose a guest</option>{plan.guests.map(g=><option key={g.id} value={g.id}>{g.name} · {g.id.slice(0,8)}</option>)}</select></label><label>Preferred neighbor<select value={preferredNeighbor} onChange={e=>setPreferredNeighbor(e.target.value)} required><option value="">Choose a guest</option>{plan.guests.filter(g=>g.id!==preferenceGuest).map(g=><option key={g.id} value={g.id}>{g.name} · {g.id.slice(0,8)}</option>)}</select></label><label>Preference value<input type="number" value={preferenceValue} onChange={e=>setPreferenceValue(e.target.value)} required/></label><button className="planner-secondary">Save preference</button></form><button className="planner-primary" onClick={auditNeighbors} disabled={loading}>Audit approved chairs</button>{audit && <div className="proposal-summary"><h3>Neighbor swap audit</h3>{audit.approvedRevision!==plan.approvedRevision&&<p className="planner-error">The approved revision changed; audit again.</p>}{audit.status==='complete'?<><p className="muted">{audit.legalPairsChecked} legal pairs checked · {audit.mutualCount} mutually beneficial · {audit.oneSidedCount} one-sided</p>{audit.mutualCount===0&&<p>No mutually beneficial legal swap found in this revision.</p>}{audit.mutualSwaps.slice(0,10).map((swap,index)=><div className="planner-line" key={index}><span>{swap.guests.map(gid=>plan.approvedGuests.find(g=>g.id===gid)?.name||gid).join(' ↔ ')}</span><span>{swap.before.join(' / ')} → {swap.after.join(' / ')}</span></div>)}</>:<p className="muted">{audit.message}</p>}</div>}</div>}
    {tab==='review' && <div className="planner-panel">{!proposal?<p className="muted">Generate or repair a plan to review changes here.</p>:<><div className="proposal-summary"><span className="status-pill">{proposal.status==='optimal'?'Minimum movement proven':'Feasible candidate'}</span><h2>{proposal.tableMoves} table moves · {proposal.chairMoves} chair changes</h2><p className="muted">{proposal.seconds}s · {proposal.searchScope === 'vacancies' ? 'Vacancy-based search' : proposal.searchScope === 'table_and_chair_matching' ? 'Table and chair matching' : 'Full chair search'} · baseline revision {proposal.baseRevision}</p>{plan.revision!==proposal.baseRevision&&<p className="planner-error">This proposal is stale. Generate a new one.</p>}</div>{proposal.chairOverrides && <div><h3>Venue change</h3><p className="muted">{proposal.label} · {proposal.resources}. {proposal.chairOverrides.filter(change=>lookup.get(change.chairId)?.chair.warm!==change.warm).length} chair warmth values change on approval.</p></div>}<h3>New and changed assignments</h3><div className="changes-list">{changes.length?changes.map(g=><div className="planner-line" key={g.id}><div><strong>{g.name}</strong><small>{location(plan.approved[g.id], true)} → {location(proposal.assignments[g.id])}</small><small>{plan.approved[g.id] ? 'Moved in this proposed repair; review the seating requirements.' : 'Newly confirmed guest.'}</small></div><span>{g.meal||'Meal not specified'}</span></div>):<p className="muted">No assignment changes.</p>}</div>{mealChanges.length>0&&<><h3>Meal and dietary changes</h3>{mealChanges.map(({guest,before})=><div key={guest.id} className="planner-line"><strong>{guest.name}</strong><span>{before.meal||'Not specified'} → {guest.meal||'Not specified'}{(before.dietary||'')!==(guest.dietary||'')&&` · Dietary: ${before.dietary||'none'} → ${guest.dietary||'none'}`}</span></div>)}</>}{departures.length>0&&<><h3>Departures</h3>{departures.map(g=><div key={g.id} className="planner-line">{g.name} · {location(plan.approved[g.id], true)}</div>)}</>}<div className="planner-actions"><button className="planner-secondary" onClick={()=>{setProposal(null);setMessage('Proposal rejected; the approved chart is unchanged.');}}>Reject</button><button className="planner-primary" disabled={plan.revision!==proposal.baseRevision} onClick={approve}>Approve seating</button></div></>}</div>}
    {importPreview && <div className="planner-modal-backdrop"><div className="planner-modal" role="dialog" aria-modal="true" aria-labelledby="import-title"><h2 id="import-title">Review imported guests</h2><p>{importPreview.guests.length} valid rows · {importPreview.unresolved.length} unresolved rows</p>{importPreview.warnings.map(w=><p className="planner-error" key={w}>{w}</p>)}<div className="changes-list">{importPreview.guests.slice(0,30).map(g=><div className="planner-line" key={g.id}><span>{g.name} {g.family&&`· ${g.family}`}</span><span>{g.rsvp}</span></div>)}{importPreview.guests.length>30&&<p className="muted">Showing first 30 of {importPreview.guests.length} valid rows.</p>}{importPreview.unresolved.map(row=><div className="planner-line planner-error" key={row.row}>Row {row.row}: {row.reason}</div>)}</div><div className="planner-actions"><button className="planner-secondary" onClick={()=>setImportPreview(null)}>Cancel</button><button className="planner-primary" disabled={!importPreview.guests.length} onClick={acceptImport}>Add valid guests</button></div></div></div>}
    </section></div></main>;
}
