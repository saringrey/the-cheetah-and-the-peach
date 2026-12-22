import * as T from 'three'
import { rand,V,tuft,spruce } from './trees.js'
import { uniforms,surface,horizon } from './light.js'
import { trailLamp } from './lamps.js'

import {readMesh} from './scans.js'
import {CABIN,clearing,inClearing} from './clearing.js'
export const path=z=>1.57*Math.sin(.256*z)+.38*Math.sin(.49*z)-.13*z
const edge=(x,z)=>Math.abs(x-path(z))
const rise=(x,z)=>Math.sin(x*.32+z*.11)+Math.sin(x*.143-z*.27)+.32*Math.sin(.89*x+z*.28)+.21*Math.sin(.7*z+.6*x)
function ground(x,z){
  const bank=T.MathUtils.smoothstep(edge(x,z),1.06,8.5)
  return .21*Math.sin(z*.36)+.21*Math.sin(z*.16)+.036*Math.cos(1.42*x+z*.93)
    +bank*(1.68+.98*rise(x,z)) + (.018+.068*bank)*rise(x*3,z*3)
}
const padY=ground(CABIN.x-.95,CABIN.z-2.6)
/** Terrain height, levelled off where the cabin stands. */
export function height(x,z){
  return T.MathUtils.lerp(ground(x,z),padY,clearing(x,z))
}
function maps(){
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=512
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='#808080';ctx.fillRect(0,0,512,512)
  const layer=document.createElement('canvas')
  const tile=document.createElement('canvas')
  let s=172
  for(let size=8;size<=512;size*=2){
    layer.width=layer.height=size
    const l=layer.getContext('2d')
    for(let x=0;x<size;x++)for(let y=0;y<size;y++){
      const c=rand(0,255)|0
      l.fillStyle='rgb('+[c,c,c]+')'
      l.fillRect(x,y,1,1)
    }
    // Interpolate across a one-texel wrap border so the snow and mist
    // never form straight seams where the noise texture repeats.
    tile.width=tile.height=size+2
    const brush=tile.getContext('2d')
    for(let x=-1;x<=1;x++)for(let y=-1;y<=1;y++)brush.drawImage(layer,1+x*size,1+y*size)
    ctx.globalAlpha=s/255
    const pad=512/size
    ctx.drawImage(tile,-pad,-pad,512+2*pad,512+2*pad)
    s*=.6
  }
  const cloud=new T.CanvasTexture(canvas)
  cloud.wrapS=cloud.wrapT=T.RepeatWrapping
  uniforms.cloud.value=cloud
  const ao=document.createElement('canvas')
  ao.width=ao.height=2048
  const c=ao.getContext('2d')
  c.fillStyle='white';c.fillRect(0,0,2048,2048)
  c.scale(12.8,12.8);c.translate(80,80)
  const shadow=new T.CanvasTexture(ao)
  shadow.flipY=false
  uniforms.shadow.value=shadow
  return function darken(x,z,r,opacity=.95){
    const g=c.createRadialGradient(x,z,0,x,z,r)
    g.addColorStop(0,'rgba(0,0,0,'+opacity+')')
    g.addColorStop(.38,'rgba(0,0,0,'+opacity*.57+')')
    g.addColorStop(1,'rgba(0,0,0,0)')
    c.fillStyle=g;c.fillRect(x-r,z-r,r*2,r*2)
  }
}
async function scans(base,key){
  const [doc,data]=await Promise.all([
    fetch(`${base}${key}.json`).then(r=>r.json()),
    fetch(`${base}${key}.bin`).then(r=>r.arrayBuffer()).then(b=>new Uint8Array(b)),
  ])
  return doc.meshes.map(mesh=>{
    const {positions,normals,uvs}=readMesh(doc,data,mesh)
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.BufferAttribute(positions,3))
    g.setAttribute('normal',new T.BufferAttribute(normals,3))
    g.setAttribute('uv',new T.BufferAttribute(uvs,2))
    const indices=b64=>new T.BufferAttribute(new Uint16Array(Uint8Array.from(atob(b64),v=>v.charCodeAt(0)).buffer),1)
    g.setIndex(indices(mesh.near))
    const lod=new T.BufferGeometry()
    lod.attributes=g.attributes
    lod.setIndex(indices(mesh.far))
    g.lod=lod
    return g
  })
}
const textures=['bark','bark-n','dirt','dirt-n','fern','fern-n','fir','height','mud','mud-n','rock','rock-n','snow','snow-n','stump','stump-n']
export async function forest(scene,base){
  const loader=new T.TextureLoader(), tex={}
  const meshes={}
  await Promise.all(['rock','fern','stump'].map(async key=>{meshes[key]=await scans(base,key)}))
  await Promise.all(textures.map(async key=>{
    const t=await loader.loadAsync(`${base}${key}.webp`)
    t.flipY=!/^(rock|stump|fern)/.test(key)
    t.wrapS=t.wrapT=T.RepeatWrapping
    t.anisotropy=key==='mud'||key==='dirt'?2:1
    tex[key]=t
  }))
  const shadow=maps()
  const dirt=surface('GROUND',tex.dirt,tex['dirt-n'],undefined,{silt:{value:tex.mud},siltN:{value:tex['mud-n']},relief:{value:tex.height},powder:{value:tex.snow},powderN:{value:tex['snow-n']}})
  // Tiles keep the distant land out of the draw list.
  for(let ix=-5;ix<5;ix++)for(let iz=-5;iz<5;iz++){
    const g=new T.PlaneGeometry(16,16,45,45).rotateX(-Math.PI/2).translate(16*ix+8,0,16*iz+8)
    const {position,uv}=g.attributes
    for(let i=0;i<position.count;i++){
      const x=position.getX(i),z=position.getZ(i)
      position.setY(i,height(x,z))
      // Let the trail fade into open snow around the cabin.
      uv.setXY(i,edge(x,z)+3*T.MathUtils.smoothstep(z,2.5,6.5)*(1-T.MathUtils.smoothstep(z,16,20)),z)
    }
    g.computeVertexNormals()
    scene.add(new T.Mesh(g,dirt))
  }
  const bark=surface('BARK',tex.bark,tex['bark-n'],[.61,.59,.58])
  const fir=surface('FIR',tex.fir,null,[.58,.64,.64])
  const debris=surface('ROCK',tex.rock,tex['rock-n'],[.99,1,1.04])
  const foliage=surface('FERN',tex.fern,tex['fern-n'],[.87,.87,.9])
  const groups=[],blockers=[]
  function batch(geo,mat,range=horizon,clear='plant'){
    const group={geo,mat,range,items:[],clear}
    if(geo.lod){
      groups.push({geo:geo.lod,mat,range,items:group.items,far:true})
    }
    groups.push(group)
    return group
  }
  const trees=Array.from({length:8},(_,i)=>{
    const [trunk,leaves]=spruce(i<3,i>5)
    return [batch(trunk,bark,horizon,'tree'),leaves&&batch(leaves,fir,horizon,'tree')]
  })
  const stones=meshes.rock.map(g=>batch(g,debris,22,'rock'))
  const ferns=meshes.fern.map(g=>batch(g,foliage,16))
  const stumps=batch(meshes.stump[0],surface('WOOD',tex.stump,tex['stump-n']),19,'rock')
  const grasses=[[.37,.36,.20],[.28,.32,.16],[.44,.38,.23]].map(c=>batch(tuft(),surface('GRASS',null,null,c),14))
  const gravel=batch(new T.DodecahedronGeometry(1,0),debris,11,'rock')
  const pick=a=>a[Math.floor(rand(0,a.length))]
  function put(group,x,z,size,yaw=rand(0,6.28),tilt=0,sink=0,stretch=1){
    const t=new T.Object3D()
    t.position.set(x,height(x,z)-sink,z)
    t.rotation.set(tilt,yaw,0,'YXZ')
    t.scale.set(size,size*stretch,size)
    t.updateMatrix()
    // Consume the same random numbers either way so the trail keeps its layout.
    if(inClearing(x,z,group.clear))return
    group.items.push({x,z,m:t.matrix})
  }
  function tree(i,x,z,size){
    const yaw=rand(0,6.28),tilt=rand(-.091,.091)
    for(const layer of trees[i])if(layer)put(layer,x,z,size,yaw,tilt)
    if(inClearing(x,z,'tree'))return
    const r=i<3?.18:.4
    shadow(x,z,size*r*5)
    shadow(x+.3,z+.5,size*r*9,.42)
    blockers.push({x,z,r:r*size+.14,top:Infinity})
  }
  for(const args of [[4,-3.9,-3.85,1.22],[3,4.3,-3.6,1.09],[1,-4.65,-7,.96],[2,3.32,-6.7,1.15],[6,-3.79,-9,1.1],[5,4,-11,1.25],[4,-5,-14.5,1],[0,-3.8,-12,.83],[0,2.2,-9.7,.95]])tree(...args)
  for(let i=0;i<2380;i++){
    let x=rand(-76,76),z=rand(-76,76)
    if(edge(x,z)<2.35 || (Math.abs(x)<5.2&&z>-12&&z<1))continue
    if(blockers.some(p=>(x-p.x)**2+(z-p.z)**2<1.34))continue
    tree(Math.floor(rand(0,8)),x,z,rand(.68,1.4))
  }
  const lamp=trailLamp(bark)
  const positions=[[1.16,-3.17,-.32],[path(-13.5)-1.54,-13.5,2.8],[path(-27)+1.53,-27,-.27],[path(-42)-1.55,-42,3.32]]
  positions.forEach(([x,z,a],i)=>{
    const l=lamp.clone()
    l.rotation.y=a;l.position.set(x,height(x,z),z)
    scene.add(l)
    uniforms.lamps.value[i].copy(l.localToWorld(V(0,1.7,0)))
    const p=l.localToWorld(V(.53,0,0))
    blockers.push({x:p.x,z:p.z,r:.32,top:p.y+2.7})
    shadow(p.x,p.z,.83)
  })
  function rock(x,z,r){
    put(pick(stones),x,z,r,rand(0,6.28),rand(-.36,.36),r*.22)
    if(inClearing(x,z,'rock'))return
    shadow(x,z,r*2.28)
    if(r>.44)blockers.push({x,z,r:r*.97,top:height(x,z)+r*.84})
  }
  rock(-3.12,-3.33,.74);rock(-3.16,-4.32,1.24);rock(2.4,-3.1,.61)
  for(let i=0;i<2100;i++){
    let x=rand(-59,59),z=rand(-59,59)
    if(edge(x,z)<1.72 || (Math.abs(x)<2.8 && z>-5 && z<1))continue
    if(i%8===0){put(stumps,x,z,rand(.6,1.32)); shadow(x,z,1.25)}
    else rock(x,z,rand(.19,1.18))
  }
  for(let i=0;i<4000;i++){
    const z=rand(-60,60),x=i%3?rand(-59,59):path(z)+rand(-3.4,3.4)
    if(edge(x,z)<1.25)continue
    const size=rand(.65,1.84)
    put(pick(ferns),x,z,size)
    shadow(x,z,.6*size,.67)
  }
  for(let i=0;i<16800;i++){
    const z=rand(-58,58),x=i%4?rand(-58,58):path(z)+rand(-3.8,3.8)
    if(edge(x,z)<rand(.84,1.52))continue
    const size=rand(.42,1.41)
    put(pick(grasses),x,z,size)
    shadow(x,z,.34*size,.51)
  }
  for(let i=0;i<2700;i++){
    let z=rand(-55,55),x=path(z)+rand(-1.74,1.74)
    const size=.01+rand()**4*.066
    put(gravel,x,z,size,rand(0,6.28),rand(-.4,.4),0,.54)
    shadow(x,z,size*2)
  }
  for(const group of groups){
    group.mesh=new T.InstancedMesh(group.geo,group.mat,group.items.length)
    group.mesh.frustumCulled=false
    group.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    scene.add(group.mesh)
  }
  let aspect=0,fov=0; const last=V(999,0,0)
  const frustum=new T.Frustum(),sphere=new T.Sphere(), vp=new T.Matrix4()
  let previous=new T.Quaternion()
  function update(camera){
    const eye=camera.position
    if(aspect===camera.aspect && Math.abs(fov-camera.fov)<.8 && last.distanceTo(eye)<.25 && previous.angleTo(camera.quaternion)<.04)return
    fov=camera.fov;aspect=camera.aspect;last.copy(eye);previous.copy(camera.quaternion)
    camera.updateMatrixWorld()
    frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse))
    for(const {mesh,items,range,geo,far} of groups){
      let count=0
      if(!geo.boundingSphere)geo.computeBoundingSphere()
      for(const {x,z,m} of items){
        const d2=(x-eye.x)**2+(z-eye.z)**2
        if(d2>range*range)continue
        if(far?d2<52:geo.lod&&d2>=52)continue
        sphere.copy(geo.boundingSphere).applyMatrix4(m)
        sphere.radius+=.58+.042*Math.sqrt(d2)
        if(!frustum.intersectsSphere(sphere))continue
        mesh.setMatrixAt(count++,m)
      }
      mesh.count=count
      mesh.instanceMatrix.needsUpdate=true
    }
  }
  return {blockers,update,tex,bark,shadow,trees}
}
