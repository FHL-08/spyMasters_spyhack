import {expect,it} from 'vitest'
import {createEngine} from '../engine'
import {session} from './session'
import {groupReceipts,incidentControls} from './incident'

async function replay(){
  const pair=await session(createEngine)
  incidentControls.forEach(pair.queue)
  await pair.advance()
  return pair.advance()
}

it('replays the live incident at tick two and retains repeated deliveries',async()=>{
  const frames=await replay()
  expect(frames).toEqual(await replay())
  for(const frame of frames){
    expect(frame.tick).toBe(2)
    expect(frame.hq).toBe(false)
    const f=frame.robots.find(r=>r.id==='F')!
    const rows=groupReceipts(f.evidence)
    expect(rows.reduce((sum,r)=>sum+r.copies,0)).toBe(f.evidence.length)
    expect(new Set(rows.map(r=>r.sender)).size).toBe(5)
    expect(new Set(rows.map(r=>r.claim.origin)).size).toBe(3)
    expect(f.decision).toEqual(frame.policy==='sender'
      ? {value:'blocked',blocked:3,clear:2}
      : {value:'clear',blocked:1,clear:2})
  }
})
