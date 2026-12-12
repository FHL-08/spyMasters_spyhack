import { BoxGeometry, InstancedMesh, CylinderGeometry, Group, Mesh, MeshStandardMaterial } from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

// One world unit per cell. The rover points north (-Z) with its pivot on the floor.
export function createSceneKit() {
  const cube = new BoxGeometry()
  const shell = new RoundedBoxGeometry(.52, .2, .74, 2, .055)
  const drum = new CylinderGeometry(1, 1, 1, 16)
  const paints = new Map<number, MeshStandardMaterial>()
  const graphite = 0x263035, rubber = 0x151b1c, alloy = 0x829296, ivory = 0xe8dfc4
  const amber = 0xffac32, mint = 0x73ffce, concrete = 0x697577
  function piece(parent: Group, color: number, x:number,y:number,z:number,
    w:number,h:number,d:number, geometry: BoxGeometry | CylinderGeometry = cube) {
    if (!paints.has(color)) paints.set(color, new MeshStandardMaterial({
      color, roughness: color === alloy ? .36 : .77, metalness: color === alloy ? .6 : .08,
      emissive: color === mint || color === amber ? color : 0, emissiveIntensity: .6
    }))
    const mesh = new Mesh(geometry, paints.get(color))
    mesh.position.set(x,y,z)
    mesh.scale.set(w,h,d)
    mesh.castShadow = mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }

  function rover(id:string) {
    const body = new Group(), scanner = new Group(), wheels: Group[] = []
    body.name = 'Rescue ' + id
    body.userData.robotId = id
    piece(body, graphite, 0,.18,0,.48,.14,.69)
    piece(body, ivory, 0,.29,0,1,1,1,shell)
    piece(body, amber, 0,.395,.13,.48,.018,.12)
    piece(body, graphite, 0,.27,-.37,.42,.085,.025)
    for (const side of [-1,1]) {
      piece(body, mint, side*.155,.27,-.386,.072,.036,.01)
      piece(body, graphite, side*.245,.4,-.07,.024,.032,.44)
      for (const z of [-.269,0,.269]) {
        const wheel = new Group()
        wheel.position.set(side*.308,.127,z)
        body.add(wheel)
        wheels.push(wheel)
        piece(wheel,rubber,0,0,0,.127,.124,.127,drum).rotation.z = Math.PI/2
        piece(wheel,alloy,side*.064,0,0,.075,.014,.075,drum).rotation.z = Math.PI/2
        piece(wheel,graphite,side*.073,0,0,.008,.023,.106)
      }
    }
    for (let i=0;i<5;i++) piece(body,graphite,0,.394,.215+i*.024,.29,.009,.012)
    piece(body,alloy,0,.47,-.12,.039,.17,.039,drum)
    scanner.position.set(0,.566,-.12)
    body.add(scanner)
    piece(scanner,graphite,0,0,0,.258,.113,.144)
    piece(scanner,amber,0,.064,0,.26,.018,.146)
    piece(scanner,mint,0,0,-.075,.15,.041,.012)
    return {body, scanner, wheels}
  }

  function facility(size:readonly [number,number], walls:ReadonlyArray<readonly [number,number]>,
    drops:ReadonlyArray<readonly [number,number]>) {
    const room = new Group()
    const [w,h] = size
    piece(room,graphite,(w-1)/2,-.09,(h-1)/2,w+.06,.16,h+.06)
    for (let x=0;x<w;x++) for (let z=0;z<h;z++)
      piece(room,0x404c50,x,-.012,z,.984,.024,.984)
    for (const [x,z] of walls) {
      piece(room,concrete,x,.26,z,.992,.52,.992)
      piece(room,0x9ba7a3,x,.54,z,.982,.04,.982)
    }
    for (const [x,z] of drops) {
      // Recess the message locker so the checkpoint remains traversable.
      piece(room,amber,x,.008,z,.94,.016,.94)
      piece(room,graphite,x,.018,z,.83,.008,.83)
      piece(room,amber,x,.024,z,.55,.006,.33)
      piece(room,graphite,x,.03,z,.39,.008,.08)
    }
    // Ribbed retaining walls, steam mains, pipe clamps and recessed work lights.
    for (const z of [-.59,h-.41]) {
      piece(room,graphite,(w-1)/2,.16,z,w,.68,.18)
      for(const y of [.21,.44])
        piece(room,y>.3?0xb06838:alloy,(w-1)/2,y,z,.086,w,.086,drum).rotation.z=Math.PI/2
      for(let x=0;x<w;x+=2){
        piece(room,graphite,x,.29,z,.14,.71,.32)
        piece(room,amber,x,.665,z,.1,.02,.25)
      }
    }
    for(const x of [-.58,w-.42]){
      piece(room,graphite,x,.18,(h-1)/2,.17,.68,h)
      for(let z=1;z<h;z+=3)piece(room,ivory,x,.53,z,.12,.025,.78)
    }
    for(const [x,z] of walls){
      if((x*7+z)%5===0){
        piece(room,graphite,x,.57,z,.75,.035,.56)
        for(let i=-2;i<=2;i++)piece(room,alloy,x,.6,z+i*.1,.67,.04,.038)
      }else if((x+z)%4===0){
        for(let i=-1;i<=1;i++)piece(room,0xe5b153,x+i*.21,.57,z,.105,.024,.52).rotation.y=-.43
      }
    }
    // Batch static pieces by geometry and finish, including the floor tiles.
    const batches=new Map<string,Mesh[]>()
    for(const child of room.children){
      const mesh=child as Mesh
      const key=mesh.geometry.uuid+(mesh.material as MeshStandardMaterial).uuid
      if(!batches.has(key))batches.set(key,[])
      batches.get(key)!.push(mesh)
    }
    room.clear()
    for(const parts of batches.values()){
      const sample=parts[0]!
      const batch=new InstancedMesh(sample.geometry,sample.material,parts.length)
      parts.forEach((part,i)=>{part.updateMatrix();batch.setMatrixAt(i,part.matrix)})
      batch.castShadow=batch.receiveShadow=true
      room.add(batch)
    }
    return room
  }

  function dispose() {
    for (const geometry of [cube, shell, drum]) geometry.dispose()
    paints.forEach(material => material.dispose())
    paints.clear()
  }
  return {rover, facility, dispose}
}
