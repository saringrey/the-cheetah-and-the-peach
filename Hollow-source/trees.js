import * as T from 'three'
export const V=(...args)=>new T.Vector3(...args)
let seed=27281
export function rand(a=0,b=1){
  seed=(1664525*seed+1013904223)>>>0
  return a+(b-a)*seed/4294967296
}
const radial=(theta,r,y=0)=>V(Math.cos(theta)*r,y,Math.sin(theta)*r)

export class Geometry {
  xyz=[]; uv=[]; idx=[]
  point(p,u,v){this.xyz.push(p.x,p.y,p.z);this.uv.push(u,v)}
  quad(a,b,c,d){this.idx.push(a,b,c,a,c,d)}
  finish(){
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(this.xyz,3))
    g.setAttribute('uv',new T.Float32BufferAttribute(this.uv,2))
    g.setIndex(this.idx)
    g.computeVertexNormals()
    if(this.distant)g.lod=this.distant.finish()
    return g
  }
  // Follow a bent centreline with a tapered, furrowed bark surface.
  limb(points,radii,sides,repeat,offset=rand()){
    let u=V(1,0,0), dist=0
    if(this.distant && (radii[0]>.02||points.length>3)){
      this.distant.limb(points,radii,points.length>6?8:3,repeat,offset)
    }
    for(let i=0;i<points.length;i++){
      const dir=points[Math.min(i+1,points.length-1)].clone().sub(points[Math.max(0,i-1)]).normalize()
      const v=dir.clone().cross(u).normalize()
      u=v.clone().cross(dir).normalize()
      if(i) dist+=points[i].distanceTo(points[i-1])
      for(let j=0;j<=sides;j++){
        const angle=j/sides*Math.PI*2
        const r=radii[i]*(1+.06*Math.sin(5*angle+dist)+.04*Math.sin(9*angle-dist*.3))
        const p=points[i].clone().addScaledVector(u,Math.cos(angle)*r).addScaledVector(v,Math.sin(angle)*r)
        let a=this.xyz.length/3
        this.point(p,j/sides*repeat+offset,dist*.54)
        if(j&&i)this.quad(a-sides-2,a-sides-1,a,a-1)
      }
    }
  }
}
const sprays=[[.302,.63,.593,.217],[.635,.948,.378,.02],[.18,.44,.68,.045],[.63,.966,.838,.454]]
function frond(needles,base,tip,side){
  const i=needles.xyz.length/3
  const [left,right,bot,top]=sprays[Math.floor(rand(0,sprays.length))]
  needles.point(base.clone().sub(side),left,bot)
  needles.point(base.clone().add(side),right,bot)
  needles.point(tip.clone().add(side),right,top)
  needles.point(tip.clone().sub(side),left,top)
  needles.quad(i,i+1,i+2,i+3)
}
export function spruce(young,dead){
  const bark=new Geometry(), needles=new Geometry()
  bark.distant=new Geometry()
  const h=young?6:rand(15,23), radius=young?.105:rand(.21,.43)
  const lean=radial(rand(0,6.28),rand(.15,1.35))
  function spine(f){
    return lean.clone().multiplyScalar(f*f).add(V(.09*Math.sin(7*f),f*h,.08*Math.sin(f*10)))
  }
  const width=f=>radius*(1-.98*f+.52*Math.exp(-f*40))
  const steps=[-.038,0,.012,.028,.055,.1,.18,.27,.36,.45,.54,.63,.72,.81,.90,1]
  bark.limb(steps.map(spine),steps.map(width),young?9:16,young?.46:1)
  for(let j=0;j<8;j++){
    const a=rand(0,6.28),r=radius*rand(2.8,6)
    bark.limb([radial(a,radius*.45,radius*1.48),radial(a,radius*1.32,radius*.32),radial(a+.22,r*.68,0),radial(a+.35,r,-.4)],
      [radius*.58,radius*.52,radius*.24,.012],7,.35)
  }
  let angle=rand(0,6)
  const crown=young?.05:rand(.24,.55)
  for(let f=young?.045:.068;f<.997;f+=rand(.006,.014)){
    angle+=rand(1.65,3.45)
    const start=spine(f)
    const live=!dead && f>crown && rand()>.09
    const size=(young?1.62:4.05)*Math.pow(1-f,.57)*rand(.55,1.26)
    const len=live?size:size*rand(.11,.78)*Math.min(1, .07+f*3.45)
    const slope=live?rand(-.45,.16)+.38*f:rand(-.8,.48)
    const end=start.clone().add(radial(angle,len,len*slope))
    const elbow=start.clone().lerp(end,.52).add(radial(angle+1.57,len*rand(-.12,.12),-len*rand(.015,.21)))
    const thick=width(f)*rand(.07,.173)+.006
    const fork=elbow.clone().lerp(end,.63).add(radial(angle+1.57,len*.043*Math.sin(angle*8),-.023*len))
    if(!live) bark.limb([start,elbow,fork,end],[thick,thick*.56,thick*.3,.002],5,.13)
    else bark.limb([start,elbow,end],[thick,thick*.56,.005],5,.13)
    const along=radial(angle,1), across=radial(angle+1.57,1)
    if(!live){
      for(let k=0;k<(len>.55?4:0);k++){
        const origin=elbow.clone().lerp(fork,rand(0,1))
        const twig=origin.clone().add(radial(angle+rand(-1.18,1.18),len*rand(.13,.46),len*rand(-.4,.32)))
        bark.limb([origin,twig],[.013,.001],3,.055)
      }
      continue
    }
    const count=Math.ceil(len*(young?6:4.3))
    for(let k=0;k<=count;k++){
      const t=k/count
      const o=t<.52?start.clone().lerp(elbow,t/.52):elbow.clone().lerp(end,(t-.52)/.48)
      const reach=(young?.54:.94)*rand(.65,1.22)*(1-.48*t)
      for(const side of [-1,1]){
        const tip=o.clone().addScaledVector(across,side*reach*rand(.34,.96)).addScaledVector(along,reach*.65)
        tip.y+=reach*rand(-.95,.44)
        frond(needles,o,tip,along.clone().multiplyScalar(reach*.5).add(V(0,reach*.25,0)))
      }
      if(k%2===0)frond(needles,o,o.clone().addScaledVector(along,reach).add(V(0,reach*.52,0)),across.clone().multiplyScalar(reach*.52))
    }
  }
  return [bark.finish(),dead?null:needles.finish()]
}

export function tuft(){
  const grass=new Geometry()
  for(let i=0;i<42;i++){
    const angle=rand(0,6.28), root=radial(angle,rand(0,.16),-.05)
    const bend=radial(angle,rand(.045,.35)),height=rand(.14,.54)
    const side=radial(angle+1.4,rand(.004,.015))
    const base=grass.xyz.length/3
    for(let j=0;j<=3;j++){
      const t=j/3
      const center=root.clone().addScaledVector(bend,t*t)
      center.y+=height*(t-.27*t*t)
      grass.point(center.clone().addScaledVector(side,1-t),0,t)
      grass.point(center.clone().addScaledVector(side,t-1),1,t)
      if(j)grass.quad(base+j*2-2,base+j*2-1,base+j*2+1,base+j*2)
    }
  }
  const g=grass.finish()
  g.lod=new T.BufferGeometry()
  g.lod.attributes=g.attributes
  g.lod.setIndex(grass.idx.slice(0,18*14))
  return g
}
