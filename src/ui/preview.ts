export type Cell = [number, number] // x,z grid coordinates, north is -z
export type Vote = 'clear' | 'blocked'
export type Policy = 'sender' | 'origin'
export type Claim = {run:string, origin:string, seq:number, tick:number, cell:Cell, vote:Vote}
export type Receipt = {sender:string, claim:Claim}
export type Decision = {value:Vote|'unknown', clear:number, blocked:number}
export type Robot = {id:string, cell:Cell, active:boolean, target:Cell|null,
  decision:Decision, evidence:Receipt[]}
export type Frame = {tick:number, policy:Policy, hq:boolean, range:number,
  size:Cell, walls:Cell[], drops:Cell[], robots:Robot[], links:[string,string][],
  metrics:{wrong:number, unresolved:number, visited:number, sent:number, rejected:number}}
export type Control = {type:'hq', online:boolean} | {type:'range', cells:number}
  | {type:'fault'|'disable', id:string, on:boolean}
export interface Engine {
  snapshot():Frame
  step(inputs:Control[]):Promise<Frame>
}
export type Factory = (seed:number, policy:Policy)=>Promise<Engine>

// Synthetic storyboard only. No cryptography, benchmark or engine imports.
const walls: Cell[] = []
for (let x=0;x<17;x++) for (let z=0;z<11;z++) {
  if (!x || !z || x===16 || z===10 ||
    ([3,13].includes(x) && ![3,7].includes(z)) ||
    ([2,8].includes(z) && [4,5,7,8,9,11,12].includes(x)) ||
    (z===5 && [1,2,4,12,14,15].includes(x))) walls.push([x,z])
}
const corridor:Cell=[8,4]
const stations:Cell[]=[[5,5],[6,3],[6,7],[10,3],[10,7],[8,5]]
export const preview:Factory = async (seed,policy) => {
  const robots:Robot[]=stations.map((cell,i)=>({
    id:'ABCDEF'[i]!, cell, active:true, target:corridor,
    decision:{value:'unknown',clear:0,blocked:0}, evidence:[]
  }))
  const metrics={wrong:0, unresolved:0, visited:6, sent:0, rejected:0}
  const state:Frame={tick:0,policy,hq:true,range:3.5,size:[17,11],walls,drops:[[8,6]],robots,links:[],metrics}
  const visited=new Set(stations.map(String))
  const snapshot=()=>structuredClone(state)
  let fault=false
  let lastSample:Claim|undefined
  function connect(){
    state.links=[]
    for(const a of robots) for(const b of robots)
      if(a.active && b.active && a.id<b.id && state.range>0 &&
        Math.hypot(a.cell[0]-b.cell[0],a.cell[1]-b.cell[1])<=state.range)
        state.links.push([a.id,b.id])
  }
  connect()
  function deliver(from:number,to:number,claim:Claim){
    const sender=robots[from]!, recipient=robots[to]!
    if(!state.links.some(pair=>pair.includes(sender.id)&&pair.includes(recipient.id)))return
    metrics.sent++
    recipient.evidence=recipient.evidence.filter(r=>r.sender!==sender.id)
    recipient.evidence.push({sender:sender.id,claim})
  }
  return {snapshot, async step(inputs){
    for(const c of inputs){
      if(c.type==='hq') state.hq=c.online
      else if(c.type==='range') state.range=c.cells
      else if(c.type==='fault') fault=c.on
      else robots.find(r=>r.id===c.id)!.active=!c.on
    }
    const tick=++state.tick
    connect()
    for(const r of robots) r.evidence=r.evidence.filter(e=>tick-e.claim.tick<=20)
    // Forward the previous observation before sampling the next one.
    for(const i of [1,2]){
      const prior=robots[i]!.evidence[0]?.claim
      if(prior && prior.tick===tick-1) deliver(i,5,prior)
    }
    for(const i of [0,3,4]){
      const sample:Claim={run:'preview-'+seed,origin:robots[i]!.id,seq:tick,tick,cell:corridor,
        vote:i===0 && fault?'blocked':'clear'}
      // Keep A's sequence stable for the two relay hops in this incident.
      if(i===0 && (!lastSample || lastSample.vote!==sample.vote || tick-lastSample.tick>=3))
        lastSample=sample
      const claim=i===0 && lastSample?lastSample:sample
      for(const j of i===0?[1,2,5]:[5])deliver(i,j,claim)
    }
    for(const [i,r] of robots.entries()){
      if(!r.active)continue
      const tally=new Map<string,Vote>()
      for(const {sender,claim} of [...r.evidence].sort((a,b)=>a.claim.tick-b.claim.tick))
        tally.set(policy==='sender'?sender:claim.origin,claim.vote)
      const clear=[...tally.values()].filter(v=>v==='clear').length, blocked=tally.size-clear
      const value=clear>=2 && clear>blocked?'clear':blocked>=2 && blocked>clear?'blocked':'unknown'
      r.decision={clear,blocked,value}
      const [x,z]=stations[i]!
      if(i===5){
        if(tick%6===3){
          if(value==='blocked')metrics.wrong++
          if(value==='unknown')metrics.unresolved++
          r.cell=value==='unknown'?[x,z]:value==='clear'?[x,z-1]:[x+1,z]
        } else if(tick%6===5) r.cell=[x,z]
      } else if(tick%6===4) {
        if(i===0)r.cell=[x,z+(state.hq?-1:1)]
        else r.cell=state.hq?[x+(x<8?-1:1),z]:[x,z+(z<5?1:-1)]
      }
      else if(tick%6===5)r.cell=[x,z]
      if(walls.some(w=>String(w)===String(r.cell))) r.cell=[x,z]
      visited.add(String(r.cell))
    }
    metrics.visited=visited.size
    connect()
    return snapshot()
  }}
}
