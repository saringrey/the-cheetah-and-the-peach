import {duration} from './intro.js'
import {score} from './score.js'
import {MeshoptSimplifier as opt} from 'meshoptimizer'
import {readMesh} from './scans.js'
import { build } from 'esbuild'
import fs from 'node:fs'
const { outputFiles } = await build({entryPoints:['main.js'],bundle:true,minify:true,write:false})
const assets={}
for(const path of fs.readdirSync('assets')) {
  const data=fs.readFileSync('assets/'+path)
  assets[path]=path.endsWith('.gltf')?JSON.parse(data):data.toString('base64')
}
await opt.ready
for(const key of ['fern','rock','stump']){
  const doc=assets[key+'.gltf']
  const data=fs.readFileSync('assets/'+key+'.bin')
  for(const mesh of doc.meshes){
    const {positions,uvs,indices}=readMesh(doc,data,mesh)
    // Retain UV boundaries and pack two index sets sharing vertex buffers.
    const simplify=(budget,error)=>{
      const [result]=opt.simplifyWithAttributes(new Uint32Array(indices),positions,3,uvs,2,[.06,.06],null,Math.min(indices.length,budget*3),error,['Prune'])
      return Buffer.from(new Uint16Array(result).buffer).toString('base64')
    }
    mesh.near=simplify({rock:2350,stump:5350,fern:970}[key],.004)
    mesh.far=simplify({rock:285,stump:570,fern:200}[key],.028)
  }
}
// Precompute the score so the player's first tap doesn't have to synthesize it.
const samples=score(duration), audio=Buffer.alloc(samples.length*2)
samples.forEach((value,i)=>audio.writeInt16LE(Math.round(32767*value),i*2))
assets.music=audio.toString('base64')
const script='/*\n'+fs.readFileSync('THREE-LICENSE.txt','utf8')+'*/\nconst files='+JSON.stringify(assets)+';'+outputFiles[0].text
fs.writeFileSync('Hollow.html',fs.readFileSync('shell.html','utf8').replace('/*GAME*/',()=>script))
