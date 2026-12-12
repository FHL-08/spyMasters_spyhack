/// <reference types="vite/client" />
import {useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {create} from 'zustand'
import {Viewport,type Rig} from './scene/Viewport'
import type {Control,Frame} from './contracts'
import {createEngine} from './engine'
import {groupReceipts,incidentControls} from './ui/incident'
import {session,type Pair} from './ui/session'
import {MessageLog} from './ui/MessageLog'
import './ui/style.css'

const useInspector=create<{selected:string,pick:(id:string)=>void}>(set=>({
  selected:'F',pick:selected=>set({selected})
}))
const metrics=['wrong','unresolved','visited','sent','rejected'] as const
const captions=['Wrong','Unresolved','Cells visited','Sealed envelopes','Rejected']
function Panel({frame,rig,fault,running,index}:{frame:Frame,rig:Rig,fault:boolean,running:boolean,index:number}){
  const {selected,pick}=useInspector()
  const robot=frame.robots.find(r=>r.id===selected)!
  const {value,clear,blocked}=robot.decision
  const rows=groupReceipts(robot.evidence)
  return <section>
    <div className="title"><span className="number">0{index+1}</span>
      <h2>{index?'Our solution · provenance-aware':'Conventional · majority by sender'}</h2>
      <span className="contact">{frame.links.length} LINKS</span>
    </div>
    <div className={frame.hq?'map':'map blackout'}>
      <Viewport {...{frame,selected,fault,pick,running,rig}}/>
      <small className="sector">B–04 &nbsp; / &nbsp; {frame.hq?'HQ ONLINE':'HQ BLACKOUT'}</small>
      <small className="coords">{new Set(rows.map(r=>r.sender)).size} reports · {new Set(rows.map(r=>r.claim.origin)).size} witnesses</small>
    </div>
    <div className="stats">{metrics.map((key,i)=><div key={key}>
      <b className={frame.metrics[key]&&(key==='wrong'||key==='rejected')?'alert':''}>{frame.metrics[key]}</b>
      {captions[i]}</div>)}</div>
    <div className="verdict">
      <strong>{selected} [{robot.cell.join(',')}] &nbsp; / &nbsp; {robot.active?'Decision':'Offline'}</strong>
      <b className={value}>{robot.active?(value==='unknown'?'DEFER':value.toUpperCase()):'DISABLED'}</b>
      <span>{blocked} blocked &nbsp; · &nbsp; {clear} clear</span>
    </div>
    <div className="history">
      {frame.rejections?.map((event,i)=><div className="alert" key={i}>
        T+{event.tick} · Claimed sender {event.sender} → {event.recipient} · {event.reason} · altered copy rejected and counted
      </div>)}
      <div className="row heading"><span>Origin → Sender → Unit</span><span>Cell</span><span>Age</span><span>Report</span></div>
      {rows.map(({sender,claim,copies},i)=><div key={i} className="row">
        <span className={claim.origin==='A' && claim.vote==='blocked' && fault?'alert':''}>
          {claim.origin}{sender!==claim.origin?' → '+sender:''} → {selected} &nbsp; #{claim.seq}{copies>1?' ×'+copies:''}</span>
        <span>{claim.cell.join(', ')}</span><span>{frame.tick-claim.tick} t</span>
        <span className={claim.vote}>{claim.vote}</span>
      </div>)}
      {!rows.length && <p>No local receipts yet. Step or play to exchange reports.</p>}
    </div>
  </section>
}
function App(){
  const {selected,pick}=useInspector()
  const [rig]=useState<Rig>(()=>({views:new Map()}))
  const [frames,show]=useState<Pair>()
  const [running,run]=useState(false),[error,fail]=useState('')
  const [fault,setFault]=useState(false),[range,setRange]=useState(0)
  const [busy,lock]=useState(true)
  const dragging=useRef(false)
  const current=useRef<Awaited<ReturnType<typeof session>>|null>(null)
  const active=useRef(false)
  const demo=useRef(0)
  function stop(e:unknown){fail(String(e));run(false);current.current=null;lock(false)}
  async function reset(play=false){
    run(false);lock(true);fail('');current.current=null
    demo.current=play?2:0
    try{
      const fresh=await session(createEngine)
      current.current=fresh
      show(fresh.initial);setRange(fresh.initial[0].range);setFault(false);pick('F')
      rig.views.values().next().value?.home()
      lock(false);run(play)
    }catch(e){stop(e)}
  }
  async function step(control?:Control){
    const pair=current.current
    if(!pair||active.current||dragging.current)return
    if(control)demo.current=0
    if(demo.current===2)incidentControls.forEach(pair.queue)
    if(control)pair.queue(control)
    active.current=true;lock(true)
    try{
      const next=await pair.advance()
      show(next)
      if(demo.current===2)setFault(true)
      if(demo.current>0 && --demo.current===0)run(false)
      if(control?.type==='fault')setFault(control.on)
    }catch(e){stop(e)}
    finally{active.current=false;lock(false)}
  }
  useEffect(()=>{void reset()},[])
  useEffect(()=>{
    if(!running||busy)return
    const timer=setTimeout(()=>void step(),1050)
    return ()=>clearTimeout(timer)
  },[running,busy,frames])
  useEffect(()=>{
    function key(e:KeyboardEvent){
      if(e.target instanceof HTMLInputElement||e.target instanceof HTMLSelectElement||e.altKey||e.ctrlKey||e.metaKey)return
      if(e.key===' ' && !(e.target instanceof HTMLButtonElement)){e.preventDefault();run(v=>!v)}
      if(e.key==='ArrowRight'&&!running)void step()
      if(/^[a-f]$/i.test(e.key))pick(e.key.toUpperCase())
      if(e.key==='Home')rig.views.values().next().value?.home()
    }
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  },[running,pick])
  const left=frames?.[0],robot=left?.robots.find(r=>r.id===selected)
  function commitRange(){
    dragging.current=false
    if(left && range!==left.range)void step({type:'range',cells:range})
  }
  return <main>
    <header><div className="insignia">✥</div><div>
      <small>RESCUE COMMAND &nbsp; / &nbsp; OPERATOR VIEW</small>
      <h1>Operation Dead Drop</h1></div>
      {left && !left.hq && <strong className="offline">HQ OFFLINE — robots on their own</strong>}
      <div className="badge">Signed + encrypted · simulated</div>
      <div className="clock"><small>SEED 42 &nbsp; / &nbsp; {running?'RUNNING':'PAUSED'}</small>
        <strong>T + {String(left?.tick??0).padStart(4,'0')}</strong></div></header>
    {error&&<div role="alert">{error} <button onClick={()=>reset()}>Retry</button></div>}
    {frames&&left&&robot&&<>
      <nav>
        <button disabled={busy} className={!left.hq?'warning':''} onClick={()=>step({type:'hq',online:!left.hq})}>
          {left.hq?'◉  Go Dark':'○  Restore HQ'}</button>
        <button disabled={busy} className={fault?'fault':''} onClick={()=>step({type:'fault',id:'A',on:!fault})}>
          {fault?'!  Clear fault A':'△  Double Agent'}</button>
        <button disabled={busy} title="Inject an altered copy alongside A’s next transmission" onClick={()=>step({type:'tamper',id:'A'})}>Tamper A</button>
        <button className="primary" onClick={()=>run(!running)}>{running?'Ⅱ  Pause':'▶  Play'}</button>
        <button disabled={busy||running} onClick={()=>step()}>Step ›</button>
        <button disabled={busy} onClick={()=>reset()}>Reset</button>
        <button disabled={busy} onClick={()=>reset(true)}>↻ Replay incident</button>
        <label>Radio <input type="range" min="0" max="12" step=".05" value={range} disabled={busy}
          onPointerDown={()=>{dragging.current=true;run(false)}} onPointerCancel={commitRange}
          onChange={e=>setRange(+e.target.value)} onPointerUp={commitRange} onKeyUp={commitRange} onBlur={commitRange}/>{range} cells</label>
        <label>Inspect <select value={selected} onChange={e=>pick(e.target.value)}>
          {left.robots.map(r=><option key={r.id}>{r.id}</option>)}</select></label>
        <button disabled={busy} onClick={()=>step({type:'disable',id:selected,on:robot.active})}>
          {robot.active?'Agent Down':'Restore'} {selected}</button>
      </nav>
      <div className="pair">{frames.map((frame,index)=><Panel key={frame.policy} {...{frame,index,rig,fault,running}}/>)}</div>
      <MessageLog frame={frames[1]} selected={selected}/>
      <footer><span><i>━━</i> Contact &nbsp; <em>┄┄</em> Lost &nbsp; <em>▣</em> Locker &nbsp; <span className="alert">●</span> Fault trace</span>
        <span>No independent obstacle sensor · Drag to orbit · Right-drag to pan · Scroll to zoom</span>
        <button onClick={()=>rig.views.values().next().value?.home()}>Home view</button></footer>
    </>}
  </main>
}
createRoot(document.getElementById('root')!).render(<App/>)
