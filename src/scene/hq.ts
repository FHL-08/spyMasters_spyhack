import * as T from 'three'
import type {Frame} from '../contracts'

// Headquarters beacon outside the facility's west wall. HQ only sends route
// waypoints in this model, so the dashed lines show dispatch, not messages.
// Online: green lamp and a line to every active robot. Go Dark: red lamp, no lines.
export function hqBeacon(frame:Frame){
  const [, h]=frame.size
  const group=new T.Group()
  group.position.set(-2.4,0,(h-1)/2)
  const concrete=new T.MeshStandardMaterial({color:0x2b3238,roughness:.9})
  const steel=new T.MeshStandardMaterial({color:0x8b949c,metalness:.6,roughness:.4})
  const lampMaterial=new T.MeshStandardMaterial({color:0x2fff9a,emissive:0x2fff9a,emissiveIntensity:1.6})
  const base=new T.Mesh(new T.BoxGeometry(1.5,.5,1.5),concrete)
  base.position.y=.25
  const mast=new T.Mesh(new T.CylinderGeometry(.08,.14,2.2,8),steel)
  mast.position.y=1.6
  const dish=new T.Mesh(new T.ConeGeometry(.45,.3,16,1,true),steel)
  dish.position.set(.25,2.3,0)
  dish.rotation.z=-Math.PI/2.6
  const lamp=new T.Mesh(new T.SphereGeometry(.17,16,12),lampMaterial)
  lamp.position.y=2.8
  const glow=new T.PointLight(0x2fff9a,6,5)
  glow.position.y=2.8
  const plate=document.createElement('canvas')
  plate.width=256;plate.height=96
  const label=new T.Mesh(new T.PlaneGeometry(1.4,.52),
    new T.MeshBasicMaterial({map:new T.CanvasTexture(plate),transparent:true}))
  label.position.set(0,.51,.2)
  label.rotation.x=-Math.PI/2
  group.add(base,mast,dish,lamp,glow,label)

  const lineMaterial=new T.LineDashedMaterial({color:0x2fff9a,dashSize:.22,gapSize:.16,transparent:true,opacity:.55})
  const lines=frame.robots.map(()=>{
    const geometry=new T.BufferGeometry().setFromPoints([new T.Vector3(),new T.Vector3()])
    const line=new T.Line(geometry,lineMaterial)
    line.frustumCulled=false
    return line
  })
  const world=new T.Group()
  world.add(group,...lines)

  let shown:boolean|null=null
  function paint(online:boolean){
    const g=plate.getContext('2d')!
    g.clearRect(0,0,256,96)
    g.fillStyle=online?'#13241c':'#2a1414'
    g.fillRect(0,0,256,96)
    g.fillStyle=online?'#7dffbf':'#ff7466'
    g.font='bold 40px monospace'
    g.fillText(online?'HQ ONLINE':'HQ DARK',18,62)
    ;(label.material.map as T.CanvasTexture).needsUpdate=true
    const color=online?0x2fff9a:0xff4b3e
    lampMaterial.color.setHex(color);lampMaterial.emissive.setHex(color)
    glow.color.setHex(color)
  }
  const top=new T.Vector3()
  // positions: robot body positions in frame.robots order, so lines follow interpolated poses.
  function update(next:Frame,positions:ReadonlyArray<T.Vector3>){
    if(shown!==next.hq){shown=next.hq;paint(next.hq)}
    lamp.getWorldPosition(top)
    next.robots.forEach((robot,i)=>{
      const line=lines[i]!,to=positions[i]
      line.visible=next.hq && robot.active && !!to
      if(!line.visible||!to)return
      const attr=line.geometry.getAttribute('position')
      attr.setXYZ(0,top.x,top.y,top.z);attr.setXYZ(1,to.x,.8,to.z);attr.needsUpdate=true
      line.computeLineDistances()
    })
  }
  function dispose(){
    for(const mesh of [base,mast,dish,lamp,label])mesh.geometry.dispose()
    ;(label.material.map as T.CanvasTexture).dispose()
    label.material.dispose()
    for(const m of [concrete,steel,lampMaterial,lineMaterial])m.dispose()
    lines.forEach(l=>l.geometry.dispose())
  }
  return {object:world,update,dispose}
}
