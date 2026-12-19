'use client';

import Link from 'next/link';
import {useEffect,useState,useRef,useMemo} from 'react';
import {AccountButton,workspaceOwner} from './Session';
import RequirementsFlow,{post} from './RequirementsFlow';
import EventDesk from './EventDesk';
import GuestDesk from './GuestDesk';
import RuleDesk from './RuleDesk';
import ReviewDesk from './ReviewDesk';
import LiveDesk from './LiveDesk';
import SocialDesk from './SocialDesk';
import { VenueViews } from './HallEntry';
import PrintStudio from './PrintStudio';
import SharePanel from './SharePanel';
import ActionDesk,{BrowserActions} from './ActionDesk';
import {chartDocument,exportChart} from './print-model.mjs';
import {blank,uid,practice,assertStructure,validate,requireThat,confirmed,solverInput} from './operations.mjs';
import {proposal,revise,decide,openWorkspace} from './revisions.mjs';
import {lockedReason,checkArgs,checkRule,readCommand,solves,mutate,destructive} from './commands.mjs';
import {count} from './text.mjs';
import InviteDesk from './InviteDesk';
import CateringDesk from './CateringDesk';
import DayDesk from './DayDesk';
import {translate,uiLanguages,storedLanguage,saveLanguage} from './i18n-ui.mjs';
import {siblings as siblingsOf,addFunction,syncInto,functionNames} from './wedding.mjs';
import './workspace.css';
import './features.css';

const tabs=['Events','Assistant','Guests','Invites','Venue','Rules','Review','Social','Catering','Day plan','Live','Print','Sharing','History','Actions'];
const history=()=>({past:[],future:[]});
const title=name=>name.replaceAll('_',' ');
function migrate() {
  const p=blank();
  try{
    const prior=JSON.parse(sessionStorage.getItem('baithak-planner-v1'));
    const chat=JSON.parse(sessionStorage.getItem('baithak-conversation-v1'));
    if(chat?.document||chat?.turns?.length) {
      p.chat=chat;
      p.guests=(chat.document?.guests||[]).map(g=>({...g,id:uid()}));
      if(chat.document)chat.document.guests=p.guests;
    }else if(prior?.tables){
      Object.assign(p,prior,{assignments:{...prior.approved}});
      p.rules=p.rules.map(r=>({...r,id:r.id||uid()}));
      if(prior.approvedTables){
        p.approvedSnapshot={...p,guests:prior.approvedGuests||p.guests,tables:prior.approvedTables,revision:prior.approvedRevision||0};
      }
    }
    assertStructure(p);
    return p;
  }catch{return blank();}
}

export default function Planner({initial='Events'}) {
  const [tab,navigate]=useState(initial), [plan,setPlan]=useState(null);
  const tabBar=useRef(null);
  useEffect(()=>{
    const bar=tabBar.current, active=bar?.querySelector('[aria-current]');
    if(active)bar.scrollTo({left:active.offsetLeft-(bar.clientWidth-active.offsetWidth)/2,behavior:'smooth'});
  },[tab,!!plan]);
  const [events,setEvents]=useState([]), [checkpoints,setPoints]=useState([]);
  const [busy,setBusy]=useState(''), [notice,notify]=useState(''), [status,setStatus]=useState('Local draft');
  const [preview,setPreview]=useState(null), [failure,setFailure]=useState(null);
  const [social,setSocial]=useState(null), [enabled,setEnabled]=useState(false);
  const [audit,setAudit]=useState(null);
  const [selectedId,select]=useState(''),[saveState,saved]=useState('Opening…');
  const [lang,setLang]=useState('en'),[online,setOnline]=useState(true);
  useEffect(()=>{
    setLang(storedLanguage());setOnline(navigator.onLine);
    const on=()=>setOnline(true),off=()=>setOnline(false);
    addEventListener('online',on);addEventListener('offline',off);
    if('serviceWorker' in navigator&&process.env.NODE_ENV==='production')navigator.serviceWorker.register('/sw.js').catch(()=>{});
    return ()=>{removeEventListener('online',on);removeEventListener('offline',off);};
  },[]);
  const t=key=>translate(lang,key);
  const db=useRef(), records=useRef(new Map()), latest=useRef(null), timeline=useRef(history()), operation=useRef();
  const issues=useMemo(()=>plan?validate(plan):[],[plan]);
  const isCurrent=()=>latest.current===plan;
  const state={undo:timeline.current.past.length,redo:timeline.current.future.length,busy,checkpoints:checkpoints.length,preview:!!preview};
  function persist(p,points=records.current.get(p.id)?.checkpoints||[],pending=null,stored=false){
    records.current.set(p.id,{plan:p,checkpoints:points,pending});
    setEvents([...records.current.values()].map(x=>x.plan));
    setPoints(points);
    if(!db.current)return;
    if(stored){saved('Saved on device');return;}
    saved('Saving…');
    db.current.write(p,points,pending).then(()=>{if(latest.current===p)saved('Saved on device');})
      .catch(e=>{if(latest.current===p)saved('Save failed · '+e.message);});
  }
  function cancel(){
    operation.current?.abort();
    operation.current=null;
    setBusy('');
  }
  function install(next,record=true,pending=null,stored=false){
    if(record){
      timeline.current={past:[...timeline.current.past.slice(-29),latest.current],future:[]};
    }
    cancel();
    latest.current=next;
    setPreview(pending);setFailure(null);setSocial(null);setAudit(null);setPlan(next);
    persist(next,undefined,pending,stored);
    if(record)syncSiblings(next);
  }
  // Person facts and shared rules follow a guest into every function of the same wedding.
  function syncSiblings(next){
    if(!next.wedding)return;
    for(const row of [...records.current.values()]){
      const other=row.plan;
      if(other.id===next.id||other.wedding?.id!==next.wedding.id)continue;
      try{
        const patched=syncInto(next,other);
        if(patched)persist(revise(other,patched,'Synced from '+next.wedding.fn,'Wedding sync'),row.checkpoints,null);
      }catch(e){saved('Sync to '+other.wedding.fn+' failed · '+e.message);}
    }
  }
  // Change another function of this wedding (used by guest replies and check-ins).
  function saveOther(id,fn,label){
    const row=records.current.get(id);
    if(!row)return false;
    try{
      if(id===latest.current?.id){
        const base=latest.current,d=structuredClone(base);
        fn(d);
        install(revise(base,d,label,'Guest portal'));
        return true;
      }
      const d=structuredClone(row.plan);
      fn(d);
      persist(revise(row.plan,d,label,'Guest portal'),row.checkpoints,null);
      return true;
    }catch(e){notify(e.message);return false;}
  }
  // Notes that do not change seating (sign-offs, checklists, photo visibility) keep the revision.
  function annotate(fn){
    try{
      const d=structuredClone(latest.current);
      fn(d);
      assertStructure(d);
      const pending=preview?{...preview,base:d}:null;
      latest.current=d;setPlan(d);setPreview(pending);persist(d,undefined,pending);
      return true;
    }catch(e){notify(e.message);return false;}
  }
  function newFunction(fn){
    const sibs=siblingsOf(plan,events);
    const {wedding,next}=addFunction(plan,fn,Math.max(...sibs.map(p=>p.wedding?.order??0))+1);
    if(!plan.wedding)annotate(d=>{d.wedding={...wedding,fn:wedding.fn};});
    open(next);navigate('Guests');notify(fn+' added. Guests were copied with RSVP pending.');
  }
  function open(next,remote=false,sharedReview=null){
    try{
      const local=remote&&records.current.get(next.id)?.plan;
      if(local){
        // Shared copies never carry private rules or notes; keep this device's.
        next={...next,rules:[...next.rules,...local.rules.filter(r=>r.private&&!next.rules.some(x=>x.id===r.id))],
          guests:next.guests.map(g=>{const mine=local.guests.find(x=>x.id===g.id);return mine?.notes&&!g.notes?{...g,notes:mine.notes}:g;})};
      }
      assertStructure(next);
      const switching=latest.current?.id!==next.id;
      timeline.current=history();
      setEnabled(false);select('');notify('');
      if(switching&&!remote){setStatus('Local draft');navigate('Events');}
      const pending=records.current.get(next.id)?.pending;
      install(next,false,remote?sharedReview:pending?.base===next?pending:null);
    }catch(e){notify(e.message);}
  }
  function remove(id){
    if(!confirm('Delete this event and its checkpoints on this device? Shared backups are separate.'))return;
    records.current.delete(id);
    db.current?.remove(id).catch(()=>saved('Could not delete saved copy.'));
    if(latest.current.id===id)open(records.current.values().next().value?.plan||blank());
    else setEvents([...records.current.values()].map(x=>x.plan));
  }
  useEffect(()=>{
    let active=true;
    (async()=>{
      try{
        const store=await openWorkspace(await workspaceOwner());
        if(!active){store.close();return;}
        db.current=store;
        const rows=await store.read();
        if(!active)return;
        rows.sort((a,b)=>b.updated-a.updated);
        records.current=new Map(rows.map(row=>[row.plan.id,row]));
        const current=rows[0]?.plan||migrate();
        const pending=rows[0]?.pending;
        install(current,false,pending?.base===current?pending:null,!!rows.length);
        // The home page's "Try the practice wedding" link: reuse a saved practice copy, else make one.
        if(new URLSearchParams(location.search).has('practice')){
          window.history.replaceState(window.history.state,'',location.pathname);
          open(rows.find(r=>r.plan.practice)?.plan||practice());
          navigate('Venue');
        }
      }catch{
        if(active){saved('Storage unavailable · temporary session');install(blank(),false);}
      }
    })();
    return ()=>{active=false;db.current?.close();operation.current?.abort();};
  },[]);
  useEffect(()=>{if(tab!=='Venue')select('');},[tab]);

  function edit(fn,label='Edited plan',actor='Planner'){
    try{
      requireThat(isCurrent(),'The event changed. Reopen the editor.');
      const d=structuredClone(plan);
      fn(d);
      d.chat.scene=null;
      if(preview?.originalFacts)d.chat.facts=preview.originalFacts;
      install(revise(plan,d,typeof label==='string'?label:'Edited plan',actor));
      notify(preview?'The draft changed. Request a fresh proposal.':'');
      return true;
    }catch(e){notify(e.message);return false;}
  }

  async function request(path,body){
    requireThat(!operation.current&&isCurrent(),'Wait for the current request to finish.');
    const controller=operation.current=new AbortController();
    setBusy(({solve:'Checking hard rules, pins and movement…',social:'Comparing shared interests…',profiles:'Looking up favourite titles…',
      replacements:'Checking replacement candidates…','venue-options':'Comparing the room options…','neighbor-audit':'Testing legal chair exchanges…'})[path]);
    const timer=setTimeout(()=>controller.abort(),45000);
    try{
      const response=await post(path,body,controller.signal);
      requireThat(isCurrent()&&!controller.signal.aborted,'The draft changed. Request a fresh result.');
      return response;
    }catch(err){
      if(controller.signal.aborted)throw new Error('Request stopped or timed out. No change was approved.');
      throw err;
    }finally{
      clearTimeout(timer);
      if(operation.current===controller){operation.current=null;setBusy('');}
    }
  }
  async function requestSocial(subject=plan){
    const data=await request('social',{...solverInput(subject),approved:subject.assignments});
    if(subject===plan)setSocial(data);
    const names=subject.guests.filter(g=>data.isolatedGuestIds.includes(g.id)).map(g=>g.name);
    return (names.length?'Potential isolation · '+names.join(', '):'No isolation flags among scored guests.')+
      ' Profile coverage '+Math.round(data.profileCoverage*100)+'%.'+(subject===plan?' See Social for individual evidence.':' Based on the open proposal.');
  }

  function propose(candidate,result,label){
    try{
      requireThat(isCurrent(),'The draft changed. Request a fresh result.');
      if(!result.assignments){setFailure(result);setPreview(null);persist(plan);}
      else {
        const item=proposal(plan,candidate,result,label);
        setPreview(item);setFailure(null);persist(plan,undefined,item);
      }
      navigate('Review');notify('');
      return true;
    }catch(e){notify(e.message);return false;}
  }
  async function accept(publish=true){
    try{
      requireThat(isCurrent(),'The event has changed. Review the latest seating.');
      const item=preview||proposal(plan,plan,{},'Manual seating');
      const next=decide(latest.current,item,publish);
      if(db.current){
        setBusy('Saving decision…');
        await db.current.write(next,checkpoints,null);
        requireThat(isCurrent(),'The draft changed. Review the current seating.');
      }
      install(next,true,null,!!db.current);notify(publish?'Approved revision '+next.revision+'. Staff reports have been updated.':'Draft ready for adjustments.');
      if(!publish)navigate('Venue');
    }catch(e){notify(e.message);}
    finally{setBusy('');}
  }
  function reject(){
    if(!preview)return;
    edit(p=>{
      p.chat.scene=null;
      if(preview.originalFacts){
        p.rejectedInstructions=[...(p.rejectedInstructions||[]),preview.label];
        p.requirements=preview.previousRequirements||'';
        p.chat.turns.push({role:'assistant',local:true,text:'Proposal rejected. Draft RSVPs and the last approved seating are unchanged.'});
      }
    },'Rejected · '+preview.label);
    notify('Proposal rejected. The last approval is unchanged.');
  }
  function onChat(chat,patch,candidate){
    requireThat(isCurrent(),'The event changed. Try again.');
    const d={...plan,...patch,chat};
    const decision=plan.organizerQuestion&&patch?.organizerQuestion===false;
    const next=patch?revise(plan,d,decision?'Answered “'+plan.pendingQuestion+'” · '+patch.organizerDecisions.at(-1).answer:
      candidate?'Proposed · '+candidate.label:chat.turns.at(-1)?.text||'Updated conversation',decision?'Planner':'Assistant'):d;
    const item=candidate?proposal(next,{...candidate.candidate,chat,requirements:next.requirements,revision:next.revision,
      pendingQuestion:'',requirementsResolved:true},candidate.result,candidate.label):null;
    if(patch){
      install(next,true,item?{...item,originalFacts:preview?.originalFacts||plan.chat.acceptedFacts||{},
        previousRequirements:preview?.previousRequirements??(plan.pendingQuestion?'':plan.requirements)}:null);
    }else{
      const pending=preview?{...preview,base:next,next:{...preview.next,chat}}:null;
      latest.current=next;setPlan(next);persist(next,undefined,pending);setPreview(pending);
    }
  }

  async function command(name,args={},agent=false){
    try{
      requireThat(isCurrent(),'This action has expired.');
      const reason=lockedReason(name,plan,state);
      requireThat(!reason,reason);
      checkArgs(name,args);
      const read=readCommand(plan,name,args);
      if(read!==undefined)return read;
      if(agent||destructive.has(name)&&name!=='clear_seating'){
        if(!confirm((agent?'Assistant requests · ':'')+title(name)+'?\n'+JSON.stringify(args).slice(0,700)))return false;
      }
      const actor=agent?'Assistant':'Planner';
      if(solves.has(name)){
        setFailure(null);notify('');
        const result=await request('solve',solverInput(plan));
        if(!propose(plan,result,plan.approvedSnapshot?'Repair seating':'Arrange seating'))return false;
        return {status:result.status,tableMoves:result.tableMoves,chairMoves:result.chairMoves,messages:result.messages,approval:'Pending review'};
      }
      switch(name){
        case 'undo':case 'redo':{
          const {past,future}=timeline.current,back=name==='undo';
          const target=(back?past:future).at(-1);
          const next=revise(plan,target,title(name),actor);
          timeline.current=back?{past:past.slice(0,-1),future:[...future,plan]}:{past:[...past,plan],future:future.slice(0,-1)};
          install(next,false);notify(title(name)+' · '+target.name);break;
        }
        case 'load_sample_wedding':open(practice());break;
        case 'save_checkpoint':{
          requireThat(!checkpoints.some(c=>c.name===args.name),'Choose a new checkpoint name.');
          persist(plan,[...checkpoints,{name:args.name,plan}],preview);
          notify('Checkpoint saved on this device.');break;
        }
        case 'restore_checkpoint':{
          const c=checkpoints.find(x=>x.name===args.name);
          requireThat(c,'Unknown checkpoint.');
          install(revise(plan,c.plan,'Restored '+c.name,actor));break;
        }
        case 'point_at':select(args.id);navigate('Venue');break;
        case 'present_plan':navigate('Review');break;
        case 'share_plan':notify(args.message);break;
        case 'ask_human':case 'ask_organizer':
          edit(p=>{p.pendingQuestion=args.question;p.organizerQuestion=true;p.requirementsResolved=false;
            p.chat.turns.push({role:'assistant',text:args.question});},args.question,'Assistant');
          navigate('Assistant');break;
        case 'wrap_up':return confirmed(plan).length+' confirmed · '+Object.keys(plan.assignments).length+' seated · '+count(issues.length,'issue')+'.';
        case 'export_chart':
          if(['pdf','print'].includes(args.format))navigate('Print');
          else exportChart(plan,args.format);
          break;
        case 'get_chart_document':return chartDocument(plan);
        case 'finalize_chart':{
          if(!confirm('Lock the approved chart and mark the staff documents final?'))return false;
          const next=revise(plan,plan,'Finalized seating',actor);
          next.finalizedRevision=next.approvedRevision=next.revision;
          next.approvedSnapshot={...next.approvedSnapshot,revision:next.revision};
          install(next);notify('Final seating locked. New edits start a draft.');navigate('Print');break;
        }
        case 'build_taste_profiles':{
          const g=plan.guests.find(g=>g.id===args.guestId);
          requireThat(g?.favorites?.length>=2&&g.favorites.length<=4,'Save two to four favourites first.');
          if(!confirm('Send only these titles to Qloo?\n'+g.favorites.join('\n')))return false;
          const {interests,matches,unmatched,needsReview}=await request('profiles',{favorites:g.favorites,consent:true});
          if(!edit(d=>{
            const guest=d.guests.find(row=>row.id===g.id);
            const added=interests.filter(t=>!guest.interests?.includes(t));
            guest.profileEvidence={matches,unmatched,needsReview,added:[...(guest.profileEvidence?.added||[]),...added]};
            guest.interests=[...new Set([...(guest.interests||[]),...interests])];
          },'Matched interests for '+g.name,actor))return false;
          notify(needsReview?'Check missing titles in Social and add category hints.':'Matched '+matches.length+' titles.');break;
        }
        default:return edit(d=>{
          if(name==='add_constraint'||name==='apply_constraint')checkRule(d,args.rule);
          if(name==='update_guest'&&(args.changes.rsvp&&args.changes.rsvp!=='confirmed'||args.changes.attendance==='cancelled')){
            const g=d.guests.find(g=>g.id===args.guestId);
            if(g?.pin){
              requireThat(confirm('Release '+g.name+'’s pin and reserved seat?'),'Cancellation skipped.');
              g.pin=null;
            }
          }
          mutate(d,name,args);
        },title(name),actor);
      }
      return true;
    }catch(e){notify(e.message);return false;}
  }
  if(!plan)return <p className="planner-loading">Opening your weddings…</p>;
  const sibs=siblingsOf(plan,events);
  const props={plan,events,open,remove,edit,command,navigate,issues,notify,preview,failure,accept,reject,
    request,propose,social,setSocial,audit,setAudit,busy,selectedId,checkpoints,lang,online,siblings:sibs,saveOther,annotate,newFunction,records};
  const current=plan.finalizedRevision===plan.revision?'Final':plan.approvedRevision===plan.revision?'Approved':'Draft';
  const locked=lockedReason('auto_arrange',plan,state);
  return <div className="planner sb-shell">
    <BrowserActions {...{plan,state,command,enabled,notify}}/>
    <header className="sb-banner">
      <Link href="/" className="wordmark">बैठक · ShaadiBaithak</Link>
      <button className="sb-event" onClick={()=>navigate('Events')}>{plan.name}<small>{current} r{plan.revision} · {status} · {saveState}</small></button>
      {!online&&<span className="sb-offline" title="Changes are saved on this device and sync when you reconnect.">{t('Offline')}</span>}
      <select className="sb-lang" aria-label="Language" value={lang} onChange={e=>{setLang(e.target.value);saveLanguage(e.target.value);}}>
        {Object.entries(uiLanguages).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
      <AccountButton/>
    </header>
    <nav className="sb-tabs" ref={tabBar} aria-label="Wedding workspace">{tabs.map(t=><button key={t}
      aria-current={tab===t?'page':undefined} onClick={()=>navigate(t)}>{translate(lang,t)}{t==='Review'&&preview&&<span className="sb-dot" aria-label="Proposal waiting"/>}</button>)}</nav>
    <FunctionBar plan={plan} siblings={sibs} open={open} add={newFunction} label={t('Add function')}/>
    {(notice||busy)&&<div className="sb-notice" role="status">{busy||notice}
      {(!busy||operation.current)&&<button aria-label={busy?'Cancel request':'Dismiss'} onClick={()=>busy?cancel():notify('')}>{busy?'Cancel':'×'}</button>}</div>}
    <div className={tab==='Assistant'?'sb-chat':'sb-body'}>
      {tab!=='Assistant'&&<div className="sb-title">
        <div><small>{plan.practice?'PRACTICE · ':''}{confirmed(plan).length} confirmed · {Object.keys(plan.assignments).length} seated · {count(issues.length,'issue')}</small>
          <h1>{t(tab==='Events'?'Wedding overview':tab)}</h1></div>
        <div className="planner-actions">
          {tab!=='Venue'&&<>
          <button className="planner-secondary" disabled={!state.undo} onClick={()=>command('undo')}>{t('Undo')}</button>
          <button className="planner-secondary" disabled={!state.redo} onClick={()=>command('redo')}>{t('Redo')}</button></>}
          {preview?tab!=='Review'&&<button className="planner-primary" onClick={()=>navigate('Review')}>Review changes</button>:
            <button className="planner-primary" title={locked} disabled={!!locked} onClick={()=>command('auto_arrange')}>{plan.approvedSnapshot?'Repair seating':'Arrange seating'}</button>}
        </div>
      </div>}
      <div hidden={tab!=='Sharing'}><SharePanel plan={plan} preview={preview} onOpen={(p,item)=>open(p,true,item)} onStatus={setStatus}/></div>
      <div key={plan.id} className="sb-panel">
        {tab==='Assistant'&&<RequirementsFlow {...{plan,onChat,navigate,command,requestSocial,preview,isCurrent}}/>}
        {tab==='Events'&&<EventDesk {...props}/>}
        {tab==='Guests'&&<GuestDesk {...props}/>}
        {tab==='Venue'&&<VenueViews {...props} violations={issues}/>}
        {tab==='Rules'&&<RuleDesk {...props}/>}
        {tab==='Review'&&<ReviewDesk {...props}/>}
        {tab==='Social'&&<SocialDesk {...props}/>}
        {tab==='Live'&&<LiveDesk {...props}/>}
        {tab==='Invites'&&<InviteDesk {...props}/>}
        {tab==='Catering'&&<CateringDesk {...props}/>}
        {tab==='Day plan'&&<DayDesk {...props}/>}
        {tab==='Print'&&<PrintStudio {...props}/>}
        {tab==='Actions'&&<ActionDesk {...props} {...{enabled,setEnabled,state}}/>}
        {tab==='History'&&<History {...props}/>}
      </div>
    </div>
  </div>;
}

function FunctionBar({plan,siblings,open,add,label}) {
  const [adding,setAdding]=useState(false);
  const used=new Set(siblings.map(p=>p.wedding?.fn));
  return <div className="sb-functions" aria-label="Wedding functions">
    {plan.wedding?siblings.map(p=><button key={p.id} aria-current={p.id===plan.id?'true':undefined} onClick={()=>p.id!==plan.id&&open(p)}>
      {p.wedding.fn}<small>{p.guests.filter(g=>g.rsvp==='confirmed').length}</small></button>)
      :<span className="sb-functions-hint">One function</span>}
    {adding?<form onSubmit={e=>{e.preventDefault();const v=e.target.elements.fn.value.trim();if(v){add(v);setAdding(false);}}}>
      <input name="fn" list="function-names" autoFocus placeholder="e.g. Sangeet" maxLength={40} aria-label="Function name"/>
      <datalist id="function-names">{functionNames.filter(n=>!used.has(n)).map(n=><option key={n} value={n}/>)}</datalist>
      <button className="sb-functions-add">Add</button><button type="button" onClick={()=>setAdding(false)} aria-label="Cancel">×</button></form>
      :<button className="sb-functions-add" onClick={()=>setAdding(true)}>+ {label}</button>}
  </div>;
}

function History({plan,checkpoints,command}) {
  return <div className="sb-two"><section className="planner-panel">
    <h2>Checkpoints on this device</h2>
    <form className="planner-actions" onSubmit={e=>{
      e.preventDefault();command('save_checkpoint',{name:e.target.elements.namedItem('label').value.trim()});e.target.reset();
    }}><label>Name<input name="label" required maxLength={80} placeholder="e.g. Before family changes"/></label><button className="planner-primary">Save checkpoint</button></form>
    {checkpoints.map(c=><div className="planner-line" key={c.name}>{c.name} · r{c.plan.revision}
      <button className="planner-secondary" onClick={()=>command('restore_checkpoint',{name:c.name})}>Restore</button></div>)}
    {!checkpoints.length&&<p className="muted">No checkpoints yet. Save one before a big change so you can return to it.</p>}
    <div className="history-danger">
      <div><strong>Reset seating chart</strong><small>Clears the current arrangement. Save a checkpoint first if you may want it back.</small></div>
      <button className="planner-secondary danger" onClick={()=>command('reset_chart')}>Reset</button>
    </div>
  </section><section className="planner-panel"><h2>Activity</h2>
    <div className="planner-scroll">{[...plan.activity].reverse().map(a=><div className="planner-line" key={a.revision}>
      <span>r{a.revision} · {a.actor} · {a.label}<small>{new Date(a.at).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})}</small></span></div>)}</div>
  </section></div>;
}
