import type * as T from 'three'
import type {Frame} from '../contracts'
import {hqBeacon} from './hq'
import {pulses} from './pulses'
import {readability} from './readability'

// Shared contract for scene add-ons, so each workstream lives in its own file
// and world.ts needs only four fixed lines. Owner: Team Coordinator.
//   import {scenePlugins} from './plugins'
//   const plugins=scenePlugins.map(make=>make(frame)); plugins.forEach(p=>scene.add(p.object))
//   in draw(), after robot positions are set:
//     for(const p of plugins) if(p.update({frame,previous,t,positions:fleet.map(r=>r.body.position),selected,camera}))dirty=true
//   first line of dispose(): plugins.forEach(p=>p.dispose())
// Rules: read only from Frame (real engine output). Never mutate frames or the
// engine. Return true from update() while an animation is still running.
export type SceneTick={
  frame:Frame              // current tick
  previous:Frame           // tick before (equals frame after a reset or jump)
  t:number                 // 0..1 tween progress since frame arrived (1 = settled)
  positions:ReadonlyArray<T.Vector3> // rendered robot positions, same order as frame.robots
  selected:string          // inspected robot id, e.g. 'F'
  camera:T.Camera
}
export type ScenePlugin={object:T.Object3D,update(tick:SceneTick):boolean,dispose():void}
export type PluginFactory=(frame:Frame)=>ScenePlugin

const hq:PluginFactory=frame=>{
  const beacon=hqBeacon(frame)
  return {object:beacon.object,dispose:beacon.dispose,update:({frame,positions})=>{beacon.update(frame,positions);return false}}
}

// Integration adds new factories here (e.g. pulses from src/scene/pulses.ts,
// readability from src/scene/readability.ts).
export const scenePlugins:PluginFactory[]=[hq,readability,pulses]
