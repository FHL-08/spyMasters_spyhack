import {useEffect,useRef,useState} from 'react'
import type {Frame} from '../contracts'
import {arrivals,SEALED_BYTES,type Message} from './messages'

const css=`
.mlog-toggle{position:fixed;right:18px;bottom:52px;z-index:40;font:600 13px/1 ui-monospace,monospace;
  padding:9px 14px;border-radius:6px;border:1px solid #ffcf72;background:#1d2329;color:#ffcf72;cursor:pointer}
.mlog-toggle:focus-visible,.mlog button:focus-visible{outline:2px solid #fff;outline-offset:2px}
.mlog{position:fixed;top:0;right:0;bottom:0;width:min(680px,56vw);z-index:50;display:flex;flex-direction:column;
  background:#14191d;border-left:1px solid #3a444c;color:#e8e1d2;font:12px/1.45 ui-monospace,monospace;
  box-shadow:-12px 0 30px #0008}
.mlog header{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid #2c353c}
.mlog h2{font-size:14px;margin:0;flex:1;letter-spacing:.06em}
.mlog header button,.mlog label{font:inherit;color:#e8e1d2}
.mlog header button{background:none;border:1px solid #4a555e;border-radius:4px;padding:4px 9px;cursor:pointer}
.mlog .note{padding:9px 14px;color:#b9b2a3;border-bottom:1px solid #2c353c}
.mlog .note b{color:#ffcf72;font-weight:600}
.mlog .head,.mlog .msg{display:grid;grid-template-columns:34px 1fr 1.35fr;gap:10px;padding:5px 14px}
.mlog .head{color:#8d978f;font-size:11px;text-transform:uppercase;border-bottom:1px solid #2c353c}
.mlog .rows{overflow:auto;flex:1}
.mlog .tick{padding:6px 14px 2px;color:#8d978f;font-size:11px;border-top:1px solid #222a30}
.mlog .msg{border-left:3px solid var(--origin,#555)}
.mlog .wire{color:#aeb7bd}
.mlog .wire em{color:#6e7a83;font-style:normal}
.mlog .echo{color:#ffcf72}
.mlog .blocked{color:#ff8a6a}.mlog .clear{color:#67ffe0}
.mlog .rejected{color:#ff5346}
.mlog .order .wire,.mlog .order{color:#2fff9a}
.mlog .lost{color:#ff4b3e;font-weight:600}
.mlog .empty{padding:18px 14px;color:#8d978f}
`
const tints:Record<string,string>={HQ:'#2fff9a',A:'#ff5346',B:'#9fb4ff',C:'#d49cff',D:'#67ffe0',E:'#ffd166',F:'#c7c7c7'}

// Operator view of envelope traffic for one simulation. Mount once beside the
// paired views, e.g. <MessageLog frame={frames[1]} selected={selected}/>.
export function MessageLog({frame,selected}:{frame:Frame,selected:string}){
  const [open,setOpen]=useState(false)
  const [onlySelected,setOnly]=useState(true)
  const prev=useRef<Frame|null>(null)
  const [log,setLog]=useState<Message[]>([])
  useEffect(()=>{
    const last=prev.current
    if(!last||frame.tick<=last.tick){ // first frame or reset
      prev.current=frame
      setLog(arrivals(null,frame))
      return
    }
    prev.current=frame
    setLog(old=>[...old,...arrivals(last,frame)])
  },[frame])
  const shown=onlySelected?log.filter(m=>m.recipient===selected||m.recipient==='ALL'):log
  const ticks=[...new Set(shown.map(m=>m.tick))].sort((a,b)=>b-a)
  return <>
    <style>{css}</style>
    <button className="mlog-toggle" aria-expanded={open} onClick={()=>setOpen(o=>!o)}>
      ✉ Messages ({log.length}){frame.hq?'':' · HQ dark'}</button>
    {open&&<aside className="mlog" aria-label="Message log">
      <header><h2>MESSAGE LOG · OPERATOR VIEW</h2>
        <label><input type="checkbox" checked={onlySelected} onChange={e=>setOnly(e.target.checked)}/> Only to {selected}</label>
        <button onClick={()=>setOpen(false)}>Close</button></header>
      <div className="note">Raw sensor readings never leave a robot. A spy on the radio sees only
        <b> sender → recipient, time and {SEALED_BYTES} B sealed</b> (AES-256-GCM, same size for clear and blocked).
        Receivers read the signed report only after verifying it.
        <b> HQ</b> sends route orders only; obstacle reports always go robot to robot, so they keep flowing when HQ goes dark. {frame.policy==='origin'?'Our solution':'Conventional'} view.</div>
      <div className="head"><span>Tick</span><span>On the wire (what a spy sees)</span><span>Read after verifying</span></div>
      <div className="rows">
        {!shown.length&&<p className="empty">No envelopes yet. Step or play to exchange reports.</p>}
        {ticks.map(t=><div key={t}>
          <div className="tick">T+{String(t).padStart(4,'0')}</div>
          {shown.filter(m=>m.tick===t).map((m,i)=>m.status==='hq-lost'
          ? <div key={i} className="msg lost" style={{['--origin' as string]:'#ff4b3e'}}>
              <span>t{m.tick}</span><span>HQ link lost · no more route orders</span>
              <span>Robots now route on their own and trust only each other's reports</span></div>
          : m.status==='order'
          ? <div key={i} className="msg order" style={{['--origin' as string]:tints.HQ}}>
              <span>t{m.tick}</span><span className="wire">HQ → {m.recipient} · route order</span>
              <span>go to waypoint [{m.cell!.join(',')}]</span></div>
          : <div key={i} className="msg"
            style={{['--origin' as string]:m.origin?tints[m.origin]:'#ff5346'}}>
            <span>t{m.tick}</span>
            <span className="wire">{m.sender} → {m.recipient} · {SEALED_BYTES} B {m.status==='rejected'?'ALTERED':'sealed'}
              {m.status==='rejected'&&<em> (claimed sender)</em>}</span>
            {m.status==='rejected'
              ? <span className="rejected">✗ altered copy rejected and counted · {m.reason}</span>
              : <span>{m.relayed
                  ? <span className="echo">echo of {m.origin}: </span>
                  : <span>{m.origin} saw: </span>}
                  [{m.cell!.join(',')}] <b className={m.vote}>{m.vote!.toUpperCase()}</b> · #{m.seq} · ✓ signed</span>}
          </div>)}
        </div>)}
      </div>
    </aside>}
  </>
}
