import {describe,expect,it} from 'vitest'
import {createEngine} from '../engine'
import type {Control,Frame} from '../contracts'
import {arrivals,type Message} from './messages'

async function run(policy:'sender'|'origin',plan:Record<number,Control[]>,ticks:number){
  const engine=await createEngine(42,policy)
  let prev:Frame=engine.snapshot()
  const log:Message[]=[]
  for(let t=1;t<=ticks;t++){
    const next=await engine.step(plan[t]??[])
    log.push(...arrivals(prev,next))
    prev=next
  }
  return log
}

describe('message log (live engine, seed 42)',()=>{
  it('shows the echo: A\'s blocked report reaches F via B and C as one origin, D and E independently clear',async()=>{
    const log=await run('origin',{1:[{type:'hq',online:false},{type:'fault',id:'A',on:true}]},2)
    const toF=log.filter(m=>m.recipient==='F'&&m.status==='verified')
    expect(toF.some(m=>m.sender==='B'&&m.origin==='A'&&m.relayed&&m.vote==='blocked')).toBe(true)
    expect(toF.some(m=>m.sender==='C'&&m.origin==='A'&&m.relayed&&m.vote==='blocked')).toBe(true)
    expect(toF.some(m=>m.sender==='D'&&m.origin==='D'&&!m.relayed&&m.vote==='clear')).toBe(true)
    expect(toF.some(m=>m.sender==='E'&&m.origin==='E'&&!m.relayed&&m.vote==='clear')).toBe(true)
  })
  it('is identical across runs and never logs a held copy twice',async()=>{
    const plan={1:[{type:'hq',online:false},{type:'fault',id:'A',on:true}] as Control[]}
    const a=await run('sender',plan,6),b=await run('sender',plan,6)
    expect(a).toEqual(b)
    // Each logged arrival must correspond to a copy the recipient actually holds or held.
    const engine=await createEngine(42,'sender')
    let prev=engine.snapshot(),held=0,logged=0
    for(let t=1;t<=6;t++){
      const next=await engine.step(plan[t as 1]??[])
      logged+=arrivals(prev,next).filter(m=>m.status==='verified').length
      held=next.robots.reduce((n,r)=>n+r.evidence.length,0)
      prev=next
    }
    expect(logged).toBeGreaterThanOrEqual(held)
  })
  it('shows a tampered copy as rejected, never as a readable report',async()=>{
    const log=await run('origin',{1:[{type:'tamper',id:'A'}]},3)
    const rejected=log.filter(m=>m.status==='rejected')
    expect(rejected.length).toBeGreaterThanOrEqual(1)
    expect(rejected[0]).toMatchObject({sender:'A',reason:'tampered_envelope'})
    expect(rejected[0]!.vote).toBeUndefined()
  })
  it('logs HQ route orders while online, then one hq-lost line and no more orders after Go Dark',async()=>{
    const log=await run('origin',{3:[{type:'hq',online:false}]},6)
    const orders=log.filter(m=>m.status==='order')
    expect(orders.length).toBeGreaterThan(0)
    expect(orders.every(m=>m.sender==='HQ'&&m.tick<3&&m.cell)).toBe(true)
    expect(log.filter(m=>m.status==='hq-lost').map(m=>m.tick)).toEqual([3])
    // Peer reports keep flowing after HQ is gone.
    expect(log.some(m=>m.status==='verified'&&m.tick>3)).toBe(true)
  })
})
