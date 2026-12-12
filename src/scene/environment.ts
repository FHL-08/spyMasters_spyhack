import * as T from 'three'
import type {Cell} from '../contracts'

// One locally painted floor atlas. Its seed is independent of simulation time.
function floorAtlas(w:number,h:number){
  const sheet=document.createElement('canvas')
  const scale=96
  sheet.width=w*scale
  sheet.height=h*scale
  const g=sheet.getContext('2d')!
  let seed=1962
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  g.scale(scale,scale)
  g.fillStyle='#202b2c'
  g.fillRect(0,0,w,h)
  for(let x=0;x<w;x++)for(let z=0;z<h;z++){
    const shade=62+Math.floor(random()*10)
    g.fillStyle='rgb('+shade+','+(shade+11)+','+(shade+13)+')'
    g.fillRect(x+.009,z+.009,.982,.982)
    g.fillStyle='#ffffff20'
    g.fillRect(x+.02,z+.02,.96,.012)
    for(const u of [.075,.925])for(const v of [.075,.925]){
      g.fillStyle='#202c2d88'
      g.fillRect(x+u,z+v,.026,.026)
    }
  }
  // Painted perimeter lanes and diagonal caution bands at the side entrances.
  g.strokeStyle='#dfb55a99'
  g.lineWidth=.045
  g.strokeRect(.38,.38,w-.76,h-.76)
  for(const side of [0,w-1]){
    g.save()
    g.translate(side,h/2-1.5)
    g.fillStyle='#252a28'
    g.fillRect(.23,0,.54,3)
    g.fillStyle='#ebac42'
    for(let i=0;i<8;i++){
      const y=i*.36
      g.beginPath()
      g.moveTo(.23,y);g.lineTo(.77,y+.18)
      g.lineTo(.77,y+.34);g.lineTo(.23,y+.16)
      g.fill()
    }
    g.restore()
  }
  g.textAlign='center'
  g.fillStyle='#d5d3af99'
  g.save()
  g.setTransform(1,0,0,1,0,0)
  g.font='bold 65px monospace'
  for(const x of [w*.26,w*.76]){
    g.fillText(x<w/2?'W–01':'E–02',x*scale,(h-1.27)*scale)
    g.fillText(x<w/2?'INTAKE':'RELAY',x*scale,1.3*scale)
  }
  g.restore()
  for(let i=0;i<130;i++){
    const x=random()*w,z=random()*h,r=.2+random()*.9
    const stain=g.createRadialGradient(x,z,0,x,z,r)
    stain.addColorStop(0,'#17110d33')
    stain.addColorStop(1,'#17110d00')
    g.fillStyle=stain
    g.fillRect(x-r,z-r,r*2,r*2)
  }
  for(let i=0;i<w*h*180;i++){
    g.fillStyle=random()<.5?'#15151233':'#e1e3d01c'
    g.fillRect(random()*w,random()*h,.012+random()*.045,.012)
  }
  const map=new T.CanvasTexture(sheet)
  map.colorSpace=T.SRGBColorSpace
  map.anisotropy=4
  return map
}

export function bunker([w,h]:Cell){
  const object=new T.Group()
  const map=floorAtlas(w,h)
  const floor=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshStandardMaterial({
    map,roughness:.88,metalness:.04,bumpMap:map,bumpScale:.014
  }))
  floor.position.set((w-1)/2,.002,(h-1)/2)
  floor.rotation.x=-Math.PI/2
  floor.receiveShadow=true
  object.add(floor)

  // Ribbed concrete shell sits outside the walkable rectangle. Lower the near wall.
  const cube=new T.BoxGeometry()
  const concrete=new T.MeshStandardMaterial({color:0x777d75,roughness:.96})
  const metal=new T.MeshStandardMaterial({color:0x354447,metalness:.56,roughness:.45})
  const lighting=new T.MeshStandardMaterial({color:0xffedcb,emissive:0xffdfa0,emissiveIntensity:1.2})
  const batches:T.InstancedMesh[]=[]
  function batch(material:T.Material,blocks:number[][]){
    const mesh=new T.InstancedMesh(cube,material,blocks.length)
    const matrix=new T.Matrix4()
    blocks.forEach(([x,y,z,sx,sy,sz],i)=>{
      mesh.setMatrixAt(i,matrix.makeScale(sx,sy,sz).setPosition(x,y,z))
    })
    mesh.castShadow=material!==lighting
    mesh.receiveShadow=true
    object.add(mesh)
    batches.push(mesh)
  }
  const walls:number[][]=[],trim:number[][]=[],strips:number[][]=[]
  for(const z of [-.84,h-.16]){
    const height=z<0?1.12:.48
    for(let x=0;x<w;x++){
      walls.push([x,height/2-.2,z,.984,height,.32])
      trim.push([x,height-.17,z,.98,.06,.36])
      if(x%3===0)walls.push([x,height/2-.14,z,.24,height+.12,.5])
    }
  }
  for(const x of [-.84,w-.16]){
    for(let z=0;z<h;z++){
      if(Math.abs(z-(h-1)/2)<1)continue
      walls.push([x,.25,z,.37,.94,.98])
      trim.push([x,.74,z,.41,.07,.98])
      if(z%2===0)walls.push([x,.32,z,.55,1.1,.21])
      strips.push([x,.79,z+.2,.12,.04,.46])
    }
  }
  batch(concrete,walls)
  batch(metal,trim)
  batch(lighting,strips)
  const lights=[.4,w-1.4].map(x=>{
    const lamp=new T.PointLight(0xffbb78,10,5.8)
    lamp.position.set(x,1.55,(h-1)/2)
    object.add(lamp)
    return lamp
  })
  let online:boolean|undefined
  function update(hq:boolean){
    if(online===hq)return
    online=hq
    lighting.color.setHex(hq?0xffedcb:0xff4331)
    lighting.emissive.setHex(hq?0xffdfa0:0xff1407)
    for(const light of lights){
      light.color.setHex(hq?0xffbc79:0xff1708)
      light.intensity=hq?11:25
    }
  }
  function dispose(){
    batches.forEach(mesh=>mesh.dispose())
    for(const resource of [floor.geometry,floor.material,map,cube,concrete,metal,lighting])resource.dispose()
  }
  return {object,update,dispose}
}
