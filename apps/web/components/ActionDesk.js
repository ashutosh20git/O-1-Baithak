'use client';
import {useEffect,useRef,useState} from 'react';
import {tools,inputSchema,lockedReason} from './commands.mjs';

function description(name) {
  return ({
    share_plan:'Announce the intended steps to the planner',
    present_plan:'Present the seating proposal for human review',
    ask_human:'Pause for a decision from the planner',ask_organizer:'Pause for a decision from the organizer',
    wrap_up:'Summarize the current event and outstanding decisions',
    auto_arrange:'Calculate a seating proposal subject to approval',
    build_taste_profiles:'Ask consent to send favourite titles for cultural matching'
  })[name]||name.replaceAll('_',' ')+' in the open wedding';
}

export function BrowserActions({enabled,plan,state,command,notify}) {
  const calls=useRef([]);
  useEffect(()=>{
    const ctx=document.modelContext||navigator.modelContext;
    if(!enabled||!ctx?.registerTool)return;
    const controller=new AbortController(), registered=[];
    for(const name of Object.keys(tools)){
      if(lockedReason(name,plan,state))continue;
      try{
        ctx.registerTool({name,description:description(name),inputSchema:inputSchema(name),
          async execute(args={},client={}){
            calls.current=calls.current.filter(t=>Date.now()-t<60000);
            if(client.signal?.aborted||controller.signal.aborted||calls.current.length>=15)throw new Error('Request expired or step limit reached.');
            calls.current.push(Date.now());
            return JSON.stringify(await command(name,args,true));
          }},{signal:controller.signal});
        registered.push(name);
      }catch(e){notify('Could not register '+name+' · '+e.message);break;}
    }
    return ()=>{
      controller.abort();
      for(const name of registered)try{ctx.unregisterTool?.(name);}catch{}
    };
  },[enabled,plan,state.busy,state.preview,state.checkpoints,state.undo,state.redo]);
  return null;
}

const readable=name=>name.charAt(0).toUpperCase()+name.slice(1).replace(/_/g,' ');

export default function ActionDesk({plan,state,command,enabled,setEnabled,checkpoints}) {
  const [chosen,setChosen]=useState('list_guests'), [data,setData]=useState('{}'), [output,setOutput]=useState('');
  const supported=!!(document.modelContext||navigator.modelContext)?.registerTool;
  const choose=name=>{
    const sample={message:'I will review unresolved rules.',question:'Keep the family together?',id:plan.tables[0]?.id,
      name:'Reception',capacity:8,guestId:plan.guests[0]?.id,otherGuestId:plan.guests[1]?.id,chairId:plan.tables[0]?.chairs[0]?.id,
      tableId:plan.tables[0]?.id,ruleId:plan.rules[0]?.id,format:'csv',guests:[{name:'Asha'}],
      rule:{type:'together',guests:plan.guests.slice(0,2).map(g=>g.id)},changes:{name:'Reception'},widthMetres:30,heightMetres:20};
    if(name==='restore_checkpoint')sample.name=checkpoints[0]?.name;
    setChosen(name);setData(JSON.stringify(Object.fromEntries(inputSchema(name).required.map(k=>[k,sample[k]??''])),null,2));setOutput('');
  };
  return <div className="sb-two"><section className="planner-panel">
    <h2>Assistant actions · {Object.keys(tools).length}</h2>
    {supported?<label><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked&&confirm('Allow a connected browser agent to read this event? Edits still ask for confirmation.'))}/> Enable WebMCP for this event</label>:
      <p>WebMCP is unavailable in this browser. Try the same actions here.</p>}
    <p className="muted">Advanced tools used by connected AI agents. Most planning is easier in the other tabs.</p>
    <div className="planner-scroll action-list">{Object.keys(tools).map(name=><div className="planner-line" key={name} aria-current={chosen===name||undefined}>
      <button className="planner-link-button" onClick={()=>choose(name)}>{readable(name)}<code>{name}</code></button>
      <span data-locked={!!lockedReason(name,plan,state)||undefined}>{lockedReason(name,plan,state)||'Available'}</span>
    </div>)}</div>
  </section><section className="planner-panel">
    <h2>{readable(chosen)}</h2><p>{description(chosen)}</p>
    <details className="action-args"><summary>Arguments (JSON)</summary>
      <small>{tools[chosen]||'No arguments'} · ? optional</small>
      <textarea rows={7} aria-label="Action arguments" value={data} onChange={e=>setData(e.target.value)}/>
    </details>
    <button className="planner-primary" disabled={!!lockedReason(chosen,plan,state)} onClick={async()=>{
      try{setOutput(JSON.stringify(await command(chosen,JSON.parse(data)),null,2));}catch(e){setOutput(e.message);}
    }}>Run action</button><pre className="planner-scroll">{output}</pre>
  </section></div>;
}
