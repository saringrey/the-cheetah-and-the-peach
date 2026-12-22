import * as T from 'three'
import { Geometry, V,rand } from './trees.js'
import { surface } from './light.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export function trailLamp(wood){
  const lamp=new T.Group()
  const iron=surface('METAL',null,null,[.123,.106,.088])
  const brass=surface('METAL',null,null,[.34,.234,.128])
  const glass=surface('GLOW',null,null)
  const pieces=new Map()
  function add(g,mat,x=0,y=0,z=0,rz=0,ry=0,rx=0){
    g.rotateX(rx).rotateZ(rz).rotateY(ry).translate(x,y,z)
    if(!pieces.has(mat))pieces.set(mat,[])
    pieces.get(mat).push(g.index?g.toNonIndexed():g)
  }
  function wire(points,r=.008,mat=iron){
    const path=new T.CatmullRomCurve3(points.map(p=>V(...p)))
    add(new T.TubeGeometry(path,24,r,7,false),mat)
  }
  // Crooked stripped sapling, old winding of iron wire and a forged bracket.
  const post=new Geometry()
  post.limb([V(.565,-.5,0),V(.56,.28,.04),V(.52,1.1,0),V(.53,2,.01),V(.56,2.58,0),V(.573,2.68,0)],
    [.154,.134,.128,.111,.095,.045],14,.45)
  add(post.finish(),wood)
  wire([[.51,2.29,0],[.26,2.42,0],[.04,2.45,0],[-.045,2.40,0],[0,2.34,0],[.038,2.375,0]],.019)
  wire([[.5,1.99,0],[.28,2.24,0],[.22,2.424,0],[.31,2.49,0],[.36,2.425,0]],.013)
  for(let i=0;i<9;i++){
    add(new T.TorusGeometry(.115,.009,6,24),iron,.537,(i<5?2.24:1.81)+i*.023,0,rand(-.07,.07),0,Math.PI/2)
  }
  for(let i=0;i<4;i++){
    add(new T.TorusGeometry(.024,.006,7,14).scale(1,1.51,1),iron,0,2.316-i*.056,0,0,i%2*1.57)
  }
  wire([[-.143,1.89,0],[-.137,2.04,0],[0,2.12,0],[.137,2.04,0],[.143,1.89,0]],.007)
  function lathe(profile,mat){
    add(new T.LatheGeometry(profile.map(([y,r])=>new T.Vector2(r,y)),36),mat)
  }
  lathe([[1.48,0],[1.48,.155],[1.49,.164],[1.505,.164],[1.516,.14],[1.56,.13],[1.58,.099],[1.58,0]],iron)
  lathe([[1.568,.082],[1.58,.1],[1.625,.112],[1.694,.109],[1.826,.09],[1.84,.074]],glass)
  lathe([[1.815,0],[1.815,.14],[1.824,.15],[1.837,.148],[1.865,.091],[1.918,.084],[1.928,.109],[1.949,.06],[1.965,.04],[1.965,0]],iron)
  for(const [y,r] of [[1.51,.15],[1.574,.099],[1.819,.149],[1.913,.086]]){
    add(new T.TorusGeometry(r,.006,6,36),brass,0,y,0,0,0,Math.PI/2)
  }
  for(let i=0;i<2;i++){
    const s=i*2-1
    wire([[s*.11,1.54,0],[s*.16,1.61,0],[s*.157,1.8,0],[s*.127,1.89,0],[s*.08,1.9,0]],.018)
    for(const z of [-1,1]){
      wire([[s*.13,1.58,0],[s*.08,1.646,z*.089],[0,1.70,z*.12],[-s*.084,1.78,z*.078],[-s*.13,1.82,0]],.0045)
    }
  }
  for(const [mat,parts] of pieces)lamp.add(new T.Mesh(mergeGeometries(parts),mat))
  return lamp
}
