import { approve, assertStructure, requireThat, seats, validate } from './operations.mjs';

export function difference(p) {
  const before=p.approvedSnapshot;
  const prior=new Map(before?.guests.map(g=>[g.id,g]));
  const current=new Map(p.guests.map(g=>[g.id,g]));
  const old=before?seats(before):new Map(), next=seats(p);
  const changes=[];
  for(const guestId of new Set([...Object.keys(p.approved),...Object.keys(p.assignments)])){
    const fromChairId=p.approved[guestId], toChairId=p.assignments[guestId];
    const a=prior.get(guestId), b=current.get(guestId), g=b||a;
    const fromTableId=old.get(fromChairId)?.t.id, toTableId=next.get(toChairId)?.t.id;
    const reason=!fromChairId?'New seating':!toChairId?'Departure':
      fromChairId!==toChairId||fromTableId!==toTableId?'Chair changed':
      a?.meal!==b?.meal||a?.dietary!==b?.dietary?'Meal changed':'';
    const label=seat=>seat&&seat.t.name+' · '+(seat.c.label||seat.position+1);
    if(reason)changes.push({guestId,fromChairId,toChairId,fromTableId,toTableId,name:g?.name||guestId,
      fromLabel:label(old.get(fromChairId)),toLabel:label(next.get(toChairId)),
      previousMeal:a?.meal,previousDietary:a?.dietary,meal:b?.meal,dietary:b?.dietary,reason,
      family:g?.family,attendance:g?.attendance});
  }
  return changes;
}

export function proposal(base, candidate, result, label) {
  requireThat(base.id===candidate.id&&base.revision===candidate.revision,'Stale proposal. Please recalculate.');
  const next={...candidate,assignments:result.assignments||candidate.assignments};
  assertStructure(next);
  const errors=validate(next);
  requireThat(!errors.length,errors[0]?.message);
  for(const g of base.guests)if(g.pin)requireThat(next.assignments[g.id]===g.pin,'Cannot move a pinned guest.');
  const reasons=new Map(result.changes?.map(c=>[c.guestId,c.reason]));
  const changes=difference(next).map(c=>({...c,reason:reasons.get(c.guestId)||c.reason}));
  return {base, next, result, label, changes};
}

export function revise(base, data, label, actor='Planner') {
  requireThat(base.id===data.id,'This edit belongs to another wedding.');
  const revision=base.revision+1;
  const entry={revision,at:new Date().toISOString(),actor,label};
  const next={...data,revision,activity:[...base.activity.slice(-499),entry]};
  assertStructure(next);
  return next;
}

export function decide(p, item, publish=true) {
  requireThat(item.base===p,'The plan changed. Request a fresh proposal.');
  const next=revise(p,item.next,(publish?'Approved · ':'Adjusted draft · ')+item.label);
  next.chat={...next.chat,acceptedFacts:next.chat.facts};
  if(publish)approve(next,item.changes);
  return next;
}

// Shared copies carry only proposed edits. Never embed another approval, history,
// source document or graph key in the pending decision.
const editableFields=['guests','tables','rules','venue','amenities','assignments'];
export function packReview(plan,item){
  if(!item||item.base!==plan)return plan;
  const patch={};
  for(const field of editableFields){
    if(JSON.stringify(plan[field])!==JSON.stringify(item.next[field]))patch[field]=item.next[field];
  }
  const {assignments,changes,...result}=item.result;
  const reasons=changes?.map(({guestId,reason})=>({guestId,reason}));
  return {...plan,pendingReview:{id:plan.id,revision:plan.revision,patch,label:item.label,
    result:{...result,changes:reasons},originalFacts:item.originalFacts,previousRequirements:item.previousRequirements}};
}

export function unpackReview(data){
  const {pendingReview:item,...plan}=data;
  if(!item||item.id!==plan.id||item.revision!==plan.revision)return {plan,pending:null};
  const next={...plan};
  for(const field of editableFields)if(Object.hasOwn(item.patch,field))next[field]=item.patch[field];
  const pending=proposal(plan,next,{...item.result,assignments:next.assignments},item.label);
  return {plan,pending:{...pending,originalFacts:item.originalFacts,previousRequirements:item.previousRequirements}};
}

// IndexedDB keeps event snapshots outside the small synchronous Web Storage quota.
// Writes to the same store execute in creation order, including rapid undo/redo.
export function openWorkspace(owner) {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('baithak-studio-'+owner,1);
    req.onupgradeneeded=()=>req.result.createObjectStore('events');
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result, versions=new Map();
      function run(mode,action){
        return new Promise((resolve,reject)=>{
          const tx=db.transaction('events',mode);
          const result=action(tx.objectStore('events'));
          tx.oncomplete=()=>resolve(result?.result);
          tx.onabort=()=>reject(tx.error);
        });
      }
      // Compare inside the write transaction. Two tabs can both edit revision N
      // into N+1, and a saved proposal can change without a revision increment.
      const version=row=>row?.token??row?.updated;
      function commit(id,row){
        return new Promise((resolve,reject)=>{
          const tx=db.transaction('events','readwrite');
          const store=tx.objectStore('events'), request=store.get(id);
          let stale=false;
          request.onsuccess=()=>{
            if(version(request.result)!==versions.get(id)){
              stale=true;
              tx.abort();
              return;
            }
            if(row)store.put(row,id);
            else store.delete(id);
          };
          tx.oncomplete=()=>{versions.set(id,version(row));resolve();};
          tx.onabort=()=>reject(stale?new Error('Another tab changed this wedding. Reload before editing or approving.'):tx.error);
        });
      }
      resolve({
        async read(){
          const rows=await run('readonly',s=>s.getAll());
          for(const row of rows)versions.set(row.plan.id,version(row));
          return rows;
        },
        write:(plan,checkpoints,pending)=>commit(plan.id,{plan,checkpoints,pending,updated:Date.now(),token:crypto.randomUUID()}),
        remove:id=>commit(id,null),
        close:()=>db.close()
      });
    };
  });
}
