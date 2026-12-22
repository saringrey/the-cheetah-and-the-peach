import {unweld,tangents,weld} from '@gltf-transform/functions'
import {generateTangents} from 'mikktspace'
import {Document,NodeIO} from '@gltf-transform/core'
import sharp from 'sharp'
import fs from 'node:fs'
import {spruce} from './trees.js'
import {trailLamp} from './lamps.js'
import {readMesh} from './scans.js'
import {surface} from './light.js'

fs.mkdirSync('models',{recursive:true})
const io=new NodeIO()
const images={}
for(const key of ['fir','bark','bark-n','rock','rock-n','fern','fern-n','stump','stump-n']){
  const image=sharp('assets/'+key+'.webp')
  const cutout=key==='fir'||key==='fern'
  images[key]=await (cutout?image.png():image.jpeg({quality:94})).toBuffer()
}
function collection(name){
  const doc=new Document(), scene=doc.createScene(name),buf=doc.createBuffer()
  const mats={}
  function tex(key){
    const mime=key==='fern'||key==='fir'?'image/png':'image/jpeg'
    return doc.createTexture(key).setImage(images[key]).setMimeType(mime)
  }
  function material(key){
    if(mats[key])return mats[key]
    const m=doc.createMaterial(key).setMetallicFactor(0).setRoughnessFactor(.78).setDoubleSided(true)
    if(images[key])m.setBaseColorTexture(tex(key))
    if(images[key+'-n'])m.setNormalTexture(tex(key+'-n'))
    if(key==='fir'||key==='fern')m.setAlphaMode('MASK').setAlphaCutoff(.355)
    if(key==='iron')m.setMetallicFactor(.81).setRoughnessFactor(.39).setBaseColorFactor([.048,.042,.039,1])
    if(key==='brass')m.setMetallicFactor(.74).setRoughnessFactor(.32).setBaseColorFactor([.39,.18,.051,1])
    if(key==='flame')m.setEmissiveFactor([1,.58,.16])
    mats[key]=m
    return m
  }
  const acc=(type,arr)=>doc.createAccessor().setType(type).setArray(arr).setBuffer(buf)
  function node(label,x){
    const m=doc.createMesh(label)
    scene.addChild(doc.createNode(label).setTranslation([x,0,0]).setMesh(m))
    return (key,{positions,normals,uvs,indices})=>{
      const p=doc.createPrimitive().setMaterial(material(key))
        .setAttribute('POSITION',acc('VEC3',positions))
        .setAttribute('NORMAL',acc('VEC3',normals))
      if(images[key])p.setAttribute('TEXCOORD_0',acc('VEC2',uvs))
      if(indices)p.setIndices(acc('SCALAR',indices))
      m.addPrimitive(p)
    }
  }
  async function write(){
    const path='models/'+name+'.glb'
    await doc.transform(unweld(),tangents({generateTangents}),weld())
    for(const mesh of doc.getRoot().listMeshes())for(const p of mesh.listPrimitives()){
      if(!p.getMaterial().getNormalTexture()){
        const t=p.getAttribute('TANGENT')
        if(t)t.dispose()
      }
      const indices=p.getIndices()
      if(!indices)continue
      const a=indices.getArray(), clean=[]
      for(let i=0;i<a.length;i+=3){
        if(a[i]!==a[i+1]&&a[i+1]!==a[i+2]&&a[i+2]!==a[i])clean.push(a[i],a[i+1],a[i+2])
      }
      indices.setArray(new a.constructor(clean))
    }
    await io.write(path,doc)
    const result=await io.read(path)
    if(result.getRoot().listMeshes().length!==doc.getRoot().listMeshes().length)throw Error(path)
  }
  return {node,write}
}
function fromThree(g){
  const {normal,position,uv}=g.attributes
  const uvs=uv.array.slice()
  for(let i=1;i<uvs.length;i+=2)uvs[i]=1-uvs[i]
  return {positions:position.array,normals:normal.array,uvs,indices:g.index?.array}
}
const trees=collection('Spruces')
for(let i=0;i<8;i++){
  const [bark,needles]=spruce(i<3,i>5)
  const add=trees.node((i<3?'Sapling':i>5?'Snag':'Spruce')+' '+(i+1),i*8)
  add('bark',fromThree(bark))
  if(needles)add('fir',fromThree(needles))
}
await trees.write()
const lamp=collection('Trail-lantern')
const add=lamp.node('Trail lantern',0)
for(const {geometry,material} of trailLamp(surface('BARK')).children){
  const kind=material.defines.BARK?'bark':material.defines.GLOW?'flame':material.uniforms.tint.value.x>.2?'brass':'iron'
  add(kind,fromThree(geometry))
}
await lamp.write()
for(const key of ['rock','fern','stump']){
  const group=collection({rock:'Mossy-rocks',fern:'Ferns',stump:'Stump'}[key])
  const doc=JSON.parse(fs.readFileSync('assets/'+key+'.gltf'))
  const data=fs.readFileSync('assets/'+key+'.bin')
  doc.meshes.forEach((mesh,i)=>group.node(key+' '+(i+1),i*(key==='rock'?4:1.2))(key,readMesh(doc,data,mesh)))
  await group.write()
}
