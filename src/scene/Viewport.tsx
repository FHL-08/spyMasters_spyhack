import {useLayoutEffect,useRef} from 'react'
import {Canvas,useFrame,useThree} from '@react-three/fiber'
import {world,type Pose} from './world'
import type {Frame} from '../ui/preview'

type View=ReturnType<typeof world>
export type Rig={views:Map<string,View>,pose?:Pose}
type Props={frame:Frame,selected:string,fault:boolean,pick:(id:string)=>void,running:boolean,rig:Rig}
function Cutaway({frame,selected,fault,pick,running,rig}:Props){
  const gl=useThree(s=>s.gl)
  const ref=useRef<View|null>(null)
  const initial=useRef(frame)
  useLayoutEffect(()=>{
    const name=initial.current.policy
    const view=world(initial.current,gl.domElement,pose=>{
      rig.pose=pose
      rig.views.forEach((other,key)=>{if(key!==name)other.apply(pose)})
    })
    if(rig.pose)view.apply(rig.pose)
    rig.views.set(name,view)
    ref.current=view
    return ()=>{rig.views.delete(name);view.dispose();ref.current=null}
  },[gl,rig])
  useFrame(()=>{
    const view=ref.current
    if(view){
      view.draw(frame,selected,fault,pick,running)
      gl.render(view.scene,view.camera)
    }
  },1)
  return null
}
export function Viewport(props:Props){
  return <Canvas shadows dpr={[1,1.6]} gl={{alpha:true,antialias:true}}>
    <Cutaway {...props}/>
  </Canvas>
}
