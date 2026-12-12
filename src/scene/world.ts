import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {bunker} from './environment'
import {scenePlugins} from './plugins'
import {createSceneKit} from './models'
import type {Frame} from '../contracts'

export type Pose={position:T.Vector3,target:T.Vector3,zoom:number}
export function world(frame:Frame, canvas:HTMLCanvasElement, sync:(pose:Pose)=>void){
  const kit=createSceneKit(), scene=new T.Scene()
  const [w,h]=frame.size, cx=(w-1)/2, cz=(h-1)/2
  const room=kit.facility(frame.size,frame.walls,frame.drops)
  const plugins=scenePlugins.map(make=>make(frame))
  plugins.forEach(p=>scene.add(p.object))
  const environment=bunker(frame.size)
  const fill=new T.HemisphereLight(0xcfeaff,0x645d56,1.45)
  scene.add(room,environment.object,fill)
  const sun=new T.DirectionalLight(0xffecd5,2.25)
  sun.position.set(cx-5,10,cz+4)
  sun.target.position.set(cx,0,cz)
  sun.castShadow=true
  const span=Math.hypot(w+2,h+2)/2
  Object.assign(sun.shadow.camera,{left:-span,right:span,top:span,bottom:-span})
  sun.shadow.mapSize.set(1024,1024)
  sun.shadow.normalBias=.012
  sun.shadow.bias=-.00018
  sun.shadow.camera.updateProjectionMatrix()
  scene.add(sun,sun.target)
  const camera=new T.OrthographicCamera(-10,10,6,-6,.1,200)
  const controls=new OrbitControls(camera,canvas)
  controls.minZoom=.5
  controls.maxZoom=5
  controls.maxPolarAngle=1.38
  controls.target.set(cx,0,cz)
  camera.position.set(cx+1.6,18,cz+18)
  controls.update()
  controls.saveState()
  let applying=false, dirty=true
  controls.addEventListener('change',()=>{
    dirty=true
    if(!applying)sync({position:camera.position.clone(),target:controls.target.clone(),zoom:camera.zoom})
  })
  function apply(p:Pose){
    dirty=true
    applying=true
    camera.position.copy(p.position)
    controls.target.copy(p.target)
    camera.zoom=p.zoom
    camera.updateProjectionMatrix()
    controls.update()
    applying=false
  }
  // Stencilled bay numbers stay attached to the concrete during camera moves.
  const stencils=Array.from({length:3},(_,index)=>{
    const plate=document.createElement('canvas')
    plate.width=256;plate.height=96
    const paint=plate.getContext('2d')!
    paint.fillStyle='#273037'
    paint.fillRect(0,0,256,96)
    paint.fillStyle='#ffcf72'
    paint.font='bold 82px monospace'
    paint.fillText('B-0'+(index+1),27,77)
    const map=new T.CanvasTexture(plate)
    map.colorSpace=T.SRGBColorSpace
    const sign=new T.Mesh(new T.PlaneGeometry(1.65,.62),new T.MeshBasicMaterial({map}))
    sign.rotation.x=-Math.PI/2
    sign.position.set(1+(w-3)*index/2,1.08,-.73)
    scene.add(sign)
    return sign
  })
  const ring=new T.Mesh(new T.RingGeometry(.56,.61,48),new T.MeshBasicMaterial({color:0xffda76}))
  ring.rotation.x=-Math.PI/2
  scene.add(ring)
  const trail=new T.Mesh(new T.BoxGeometry(.16,.025,1),new T.MeshBasicMaterial({color:0xffda76}))
  scene.add(trail)
  const fleet=frame.robots.map(r=>{
    const rover=kit.rover(r.id)
    rover.body.position.set(r.cell[0],.04,r.cell[1])
    scene.add(rover.body)
    const tag=document.createElement('button')
    tag.className='marker'
    tag.setAttribute('aria-label','Inspect '+r.id)
    canvas.parentElement!.append(tag)
    return {...rover,tag}
  })
  const edges=frame.robots.flatMap((a,i)=>frame.robots.slice(i+1).map((b,k)=>{
    const line=new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(),new T.Vector3()]),
      new T.LineDashedMaterial({dashSize:.14,gapSize:.14,transparent:true}))
    line.computeLineDistances()
    const pulse=new T.Mesh(new T.SphereGeometry(.085,8,6),new T.MeshBasicMaterial())
    scene.add(line,pulse)
    return {a:a.id,b:b.id,i,j:i+k+1,line,pulse,last:-1}
  }))
  let previous=frame, width=0,height=0,start=0, inspected=''
  let lastRunning=false
  const reduced=matchMedia('(prefers-reduced-motion: reduce)')
  const pos=new T.Vector3()
  // Fit co-located units inside their real grid cell. Never change engine positions.
  function placement(snapshot:Frame,index:number){
    const robot=snapshot.robots[index]!
    const peers=snapshot.robots.filter(r=>r.cell[0]===robot.cell[0]&&r.cell[1]===robot.cell[1])
    if(peers.length===1)return {x:0,z:0,scale:1}
    const angle=2*Math.PI*peers.indexOf(robot)/peers.length+Math.PI/2
    return {x:.28*Math.cos(angle),z:.28*Math.sin(angle),scale:Math.min(.5,1.65/peers.length)}
  }
  function draw(next:Frame, selected:string, fault:boolean, pick:(id:string)=>void, running:boolean){
    const now=performance.now()
    if(next!==frame){
      dirty=true
      previous=next.tick===frame.tick+1?frame:next
      frame=next
      start=now
      if(next.tick===0)edges.forEach(edge=>edge.last=-1)
    }
    if(width!==canvas.clientWidth||height!==canvas.clientHeight){
      dirty=true
      width=canvas.clientWidth;height=canvas.clientHeight
      const aspect=width/Math.max(1,height)
      const half=Math.max((w+.12*h+5.5)/aspect,h*.72+w*.064+3.1)/2
      camera.left=-half*aspect;camera.right=half*aspect
      camera.top=half;camera.bottom=-half
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld()
    const t=reduced.matches?1:Math.min(1,(now-start)/540)
    if(!dirty && !running && !lastRunning && inspected===selected)return false
    dirty=t<1
    environment.update(frame.hq)
    fill.intensity=frame.hq?1.45:1.25
    sun.intensity=frame.hq?2.25:1.95
    lastRunning=running
    inspected=selected
    const labels:{x:number,y:number}[]=[]
    for(const [i,r] of frame.robots.entries()){
      const {body,wheels,scanner,tag}=fleet[i]!
      const [x,z]=previous.robots[i]!.cell, dx=r.cell[0]-x,dz=r.cell[1]-z
      const f=Math.abs(dx)+Math.abs(dz)>1?1:t*t*(3-2*t)
      const from=placement(previous,i), to=placement(frame,i)
      body.scale.setScalar(T.MathUtils.lerp(from.scale,to.scale,f))
      body.position.set(x+dx*f+T.MathUtils.lerp(from.x,to.x,f),.04,z+dz*f+T.MathUtils.lerp(from.z,to.z,f))
      if(dx||dz){
        body.rotation.y=Math.atan2(-dx,-dz)
        wheels.forEach(wheel=>wheel.rotation.x=-f*Math.PI*2)
      }
      if(r.active && running && !reduced.matches) scanner.rotation.y=Math.sin(now*.002+i)*1.15
      if(selected===r.id){
        ring.position.set(x+dx*f,.08,z+dz*f)
        trail.visible=Math.abs(dx)+Math.abs(dz)===1
        trail.scale.z=f
        trail.position.set(x+dx*f/2,.06,z+dz*f/2)
        trail.rotation.y=body.rotation.y
      }
      pos.copy(body.position);pos.y=.52
      pos.project(camera)
      const px=(pos.x+1)*width/2, py=(1-pos.y)*height/2
      let yLabel=py-17
      for(let slot=0;slot<12;slot++){
        yLabel=py+(slot%2===0?-1:1)*(17+Math.floor(slot/2)*24)
        if(yLabel>10 && yLabel<height-10 && !labels.some(p=>Math.abs(px-p.x)<30 && Math.abs(yLabel-p.y)<23))break
      }
      labels.push({x:px,y:yLabel})
      tag.style.transform='translate(-50%,-50%) translate('+px+'px,'+yLabel+'px)'
      tag.style.setProperty('--stem',Math.max(0,Math.abs(yLabel-py)-14)+'px')
      tag.dataset.side=yLabel<py?'above':'below'
      if(tag.dataset.tick!==String(frame.tick)||tag.dataset.selected!==selected){
        tag.dataset.tick=String(frame.tick)
        tag.dataset.selected=selected
        tag.className='marker'+(r.id===selected?' selected':'')+(!r.active?' down':fault&&r.id==='A'?' fault':'')
        tag.textContent=r.id+(!r.active?' ×':fault&&r.id==='A'?' !':'')
        tag.onclick=()=>pick(r.id)
      }
    }
    const positions=fleet.map(r=>r.body.position)
    for(const p of plugins) if(p.update({frame,previous,t,positions,selected,camera}))dirty=true
    for(const edge of edges){
      const {a,b,i,j,line,pulse}=edge
      const live=frame.links.some(l=>l.includes(a)&&l.includes(b))
      if(live)edge.last=frame.tick
      line.visible=live || (edge.last>=0 && frame.tick-edge.last===1)
      pulse.visible=false
      if(!line.visible)continue
      const u=fleet[i]!.body.position,v=fleet[j]!.body.position
      const attr=line.geometry.getAttribute('position')
      attr.setXYZ(0,u.x,.72,u.z);attr.setXYZ(1,v.x,.72,v.z);attr.needsUpdate=true
      line.frustumCulled=false
      if(!live){
        const distances=line.geometry.getAttribute('lineDistance')
        distances.setX(1,u.distanceTo(v))
        distances.needsUpdate=true
      }
      const receipt=(index:number,sender:string)=>frame.robots[index]!.evidence
        .filter(e=>e.sender===sender).sort((l,r)=>r.claim.tick-l.claim.tick)[0]
      const forward=receipt(j,a),back=receipt(i,b)
      const report=b===selected?forward??back:a===selected?back??forward:forward??back
      const bad=report?.claim.vote==='blocked'&&report.claim.origin==='A'&&fault
      line.material.color.setHex(!live?0xffbf57:bad?0xff5346:0x67ffe0)
      line.material.opacity=(a===selected||b===selected)? .98 : bad?.62:.21
      line.material.gapSize=live?0:.14
      if(live && report && t<1 && !previous.robots[report===forward?j:i]!.evidence.some(e=>
        e.sender===report.sender && e.claim.origin===report.claim.origin && e.claim.seq===report.claim.seq)){
        pulse.visible=true
        pulse.position.lerpVectors(u,v,report===forward?t:1-t);pulse.position.y=.72
        pulse.material.color.copy(line.material.color)
      }
    }
    return true
  }
  function dispose(){
    plugins.forEach(p=>p.dispose())
    environment.dispose()
    controls.dispose()
    fleet.forEach(r=>r.tag.remove())
    room.children.forEach(m=>(m as T.InstancedMesh).dispose())
    for(const m of [ring,trail,...edges.flatMap(e=>[e.line,e.pulse])]){
      m.geometry.dispose();m.material.dispose()
    }
    stencils.forEach(sign=>{
      sign.material.map?.dispose()
      sign.material.dispose()
      sign.geometry.dispose()
    })
    sun.shadow.dispose()
    kit.dispose()
  }
  return {scene,camera,draw,dispose,apply,home:()=>controls.reset()}
}
