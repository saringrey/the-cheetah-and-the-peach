import {Document,NodeIO} from '@gltf-transform/core'
import {weld} from '@gltf-transform/functions'
import * as T from 'three'
import {opening,duration} from './intro.js'
import {makeGirl} from './girl.js'
import fs from 'node:fs'

// Use the same joint hierarchy as the game and bake local, in-place motion.
// Vertex colors allow use in a standard glTF viewer without our game shaders.
async function exportPerformance(file,root,clips){
  const doc=new Document(), buffer=doc.createBuffer()
  const mat=doc.createMaterial('Vertex colors').setDoubleSided(true).setMetallicFactor(0).setRoughnessFactor(.73)
  const attr=(type,data)=>doc.createAccessor().setType(type).setBuffer(buffer).setArray(data)
  const joints=new Map()
  function convert(group){
    const node=doc.createNode(group.name)
      .setTranslation(group.position.toArray())
      .setRotation(group.quaternion.toArray())
      .setScale(group.scale.toArray())
    joints.set(group,node)
    for(const child of group.children){
      if(!child.isMesh){
        node.addChild(convert(child))
        continue
      }
      const geo=child.geometry.index?child.geometry.toNonIndexed():child.geometry
      const {position,normal,pigment=geo.attributes.color}=geo.attributes
      const rgb=new Float32Array(3*pigment.count)
      const color=new T.Color()
      for(let i=0;i<pigment.count;i++){
        color.fromBufferAttribute(pigment,i).convertSRGBToLinear().toArray(rgb,i*3)
      }
      const p=doc.createPrimitive().setMaterial(mat)
        .setAttribute('POSITION',attr('VEC3',position.array))
        .setAttribute('NORMAL',attr('VEC3',normal.array))
        .setAttribute('COLOR_0',attr('VEC3',rgb))
      node.setMesh(doc.createMesh(child.name).addPrimitive(p))
    }
    return node
  }
  doc.createScene('Hollow').addChild(convert(root))
  for(const [label,period,sample] of clips){
    const animation=doc.createAnimation(label)
    const count=Math.ceil(period*36)
    const times=attr('SCALAR',Float32Array.from({length:count+1},(_,i)=>i*period/count))
    const tracks=[]
    for(const [group,node] of joints){
      for(const [key,path] of [['position','translation'],['quaternion','rotation'],['scale','scale']]){
        tracks.push({node,path,property:group[key],frames:[]})
      }
    }
    for(let i=0;i<=count;i++){
      sample(i/count)
      for(const t of tracks)t.frames.push(...t.property.toArray())
    }
    for(const {node,path,frames} of tracks){
      const n=path==='rotation'?4:3
      if(!frames.some((x,i)=>Math.abs(x-frames[i%n])>1e-6))continue
      const sampler=doc.createAnimationSampler().setInput(times).setInterpolation('LINEAR')
        .setOutput(attr('VEC'+n,new Float32Array(frames)))
      animation.addSampler(sampler).addChannel(doc.createAnimationChannel().setSampler(sampler)
        .setTargetNode(node).setTargetPath(path))
    }
  }
  await doc.transform(weld())
  for(const mesh of doc.getRoot().listMeshes())for(const p of mesh.listPrimitives()){
    const idx=p.getIndices(),a=idx.getArray(),out=[]
    for(let i=0;i<a.length;i+=3){
      if(a[i]!==a[i+1]&&a[i]!==a[i+2]&&a[i+1]!==a[i+2])out.push(a[i],a[i+1],a[i+2])
    }
    idx.setArray(new a.constructor(out))
  }
  fs.mkdirSync('models',{recursive:true})
  const io=new NodeIO()
  await io.write(file,doc)
  const model=await io.read(file)
  console.log(model.getRoot().listAnimations().map(a=>[a.getName(),a.listChannels().length]))

}

const girl=makeGirl()
const gait=run=>u=>{
  const cycle=2*Math.PI*u
  girl.pose(.1*Math.sin(cycle),cycle,1,run)
}
await exportPerformance('models/Girl.glb',girl.root,[
  ['Idle',4.1,u=>girl.pose(2.05*(1-Math.cos(2*Math.PI*u)),0,0,0)],
  ['Walk',.655,gait(0)],['Run',.467,gait(1)]
])

// Bake both characters in the same coordinate system so the feet of the
// robin follow the mitten even in viewers without procedural animation.
const tableau=new T.Group()
tableau.name='First snow'
tableau.add(girl.root)
const camera=new T.PerspectiveCamera(65,16/9,.035,38)
const movie=opening(tableau,girl,camera)
function sample(u){
  const time=u*duration
  girl.pose(time,0,0,0)
  movie.frame(time)
  if(!movie.robin.visible)movie.robin.scale.setScalar(.00001)
}
sample(6.6/duration)
await exportPerformance('models/First-snow.glb',tableau,[['First snow',duration,sample]])
movie.finish()
