import type {Control,Factory,Frame} from '../contracts'

export type Pair=[Frame,Frame]
export async function session(factory:Factory){
  const [left,right]=await Promise.all([factory(42,'sender'),factory(42,'origin')])
  const pending:Control[]=[]
  let busy=false
  return {
    initial:[left.snapshot(),right.snapshot()] as Pair,
    queue(control:Control){pending.push(control)},
    async advance():Promise<Pair>{
      if(busy) throw Error('Step already in progress')
      busy=true
      const batch=pending.splice(0)
      try{
        const frames=await Promise.all([left.step(structuredClone(batch)),right.step(structuredClone(batch))])
        if(frames[0].tick!==frames[1].tick)throw Error('Clocks diverged')
        return frames
      }finally{busy=false}
    }
  }
}
