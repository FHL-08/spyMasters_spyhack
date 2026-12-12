import type {Cell,Frame,RejectReason,Vote} from '../contracts'

// Fixed sealed payload per envelope: 512 B padded SignedClaim + 16 B GCM tag
// (confirmed by Neon on #message-board). Padding makes clear and blocked votes
// the same length on the wire.
export const SEALED_BYTES=528

export type Message={
  tick:number
  sender:string
  recipient:string
  status:'verified'|'rejected'
  origin?:string
  seq?:number
  cell?:Cell
  vote?:Vote
  relayed?:boolean
  reason?:RejectReason
}

const key=(sender:string,c:{origin:string,seq:number,tick:number,cell:Cell,vote:Vote})=>
  [sender,c.origin,c.seq,c.tick,c.cell.join(','),c.vote].join('|')

// Messages that arrived during next.tick: receipts each robot holds now but
// did not hold in prev, plus envelopes rejected on this tick. Sorted so all
// copies of one original observation sit together.
export function arrivals(prev:Frame|null,next:Frame):Message[]{
  const out:Message[]=[]
  for(const robot of next.robots){
    // Robots can hold identical copies of one envelope's report (e.g. direct and
    // via a dead drop), so compare copy counts rather than membership.
    const before=new Map<string,number>()
    for(const e of prev?.robots.find(r=>r.id===robot.id)?.evidence??[]){
      const k=key(e.sender,e.claim);before.set(k,(before.get(k)??0)+1)
    }
    for(const {sender,claim} of robot.evidence){
      const k=key(sender,claim),held=before.get(k)??0
      if(held>0){before.set(k,held-1);continue}
      out.push({tick:next.tick,sender,recipient:robot.id,status:'verified',origin:claim.origin,
        seq:claim.seq,cell:claim.cell,vote:claim.vote,relayed:sender!==claim.origin})
    }
  }
  for(const r of next.rejections??[]){
    if(r.tick!==next.tick)continue
    out.push({tick:next.tick,sender:r.sender,recipient:r.recipient,status:'rejected',reason:r.reason})
  }
  return out.sort((a,b)=>(a.origin??'~').localeCompare(b.origin??'~')||Number(a.relayed??0)-Number(b.relayed??0)
    ||a.sender.localeCompare(b.sender)||a.recipient.localeCompare(b.recipient))
}
