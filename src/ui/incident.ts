import type {Control,Receipt} from '../contracts'

export const incidentControls:Control[]=[
  {type:'hq',online:false},
  {type:'fault',id:'A',on:true}
]

// A checkpoint and a radio hop can deliver the same signed observation.
// Keep the receipt multiplicity visible without tallying votes in the UI.
export function groupReceipts(evidence:Receipt[]){
  const grouped=new Map<string,Receipt & {copies:number}>()
  for(const {sender,claim} of evidence){
    const key=JSON.stringify([sender,claim.run,claim.origin,claim.seq,claim.tick,claim.cell,claim.vote])
    const row=grouped.get(key)
    if(row)row.copies++
    else grouped.set(key,{sender,claim,copies:1})
  }
  return [...grouped.values()].sort((a,b)=>b.claim.tick-a.claim.tick||
    a.claim.origin.localeCompare(b.claim.origin)||a.sender.localeCompare(b.sender))
}
