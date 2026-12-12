import {describe,expect,it} from 'vitest'
import {preview} from './preview'
import type {Control} from '../contracts'
import {session} from './session'

async function incident(){
  const pair=await session(preview)
  pair.queue({type:'hq',online:false})
  await pair.advance()
  pair.queue({type:'fault',id:'A',on:true})
  await pair.advance()
  return pair.advance()
}
describe('Operator preview only',()=>{
  it('replays the same incident with one repeated observation',async()=>{
    const result=await incident()
    expect(result).toEqual(await incident())
    const [left,right]=result.map(f=>f.robots.find(r=>r.id==='F')!)
    expect(left!.decision).toEqual({value:'blocked',blocked:3,clear:2})
    expect(right!.decision).toEqual({value:'clear',blocked:1,clear:2})
    expect(left!.cell).not.toEqual(right!.cell)
    expect(left!.evidence).toEqual(right!.evidence)
    const copies=left!.evidence.filter(e=>e.claim.origin==='A')
    expect(copies).toHaveLength(3)
    expect(new Set(copies.map(e=>e.claim.seq)).size).toBe(1)
  })
  it('keeps isolated receivers undecided and disabled units stationary',async()=>{
    const pair=await session(preview)
    pair.queue({type:'range',cells:0})
    pair.queue({type:'disable',id:'B',on:true})
    for(let i=0;i<24;i++)for(const f of await pair.advance()){
      expect(f.links).toHaveLength(0)
      expect(f.robots[1]!.cell).toEqual(pair.initial[0].robots[1]!.cell)
      expect(f.robots[5]!.decision.value).toBe('unknown')
      expect(f.metrics.sent).toBe(0)
    }
  })
  it('sends identical detached batches and prevents overlapping steps',async()=>{
    const calls:Control[][]=[]
    const pair=await session(async(seed,policy)=>{
      const engine=await preview(seed,policy)
      return {...engine,step:async batch=>{calls.push(batch);return engine.step(batch)}}
    })
    pair.queue({type:'hq',online:false})
    const first=pair.advance()
    await expect(pair.advance()).rejects.toThrow('Step already in progress')
    await first
    expect(calls[0]).toEqual(calls[1])
    expect(calls[0]).not.toBe(calls[1])
    expect(pair.initial[0].tick).toBe(0)
  })
})
