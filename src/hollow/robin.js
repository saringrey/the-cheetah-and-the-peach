import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {LAMPS,uniforms} from './light.js'

// Soft vertex-coloured plush, for the robin.
export const plush=()=>new T.ShaderMaterial({
    vertexColors:true,uniforms,
    vertexShader:`
      varying vec3 N,P,dye;
      void main(){
        P=(modelMatrix*vec4(position,1.)).xyz;
        dye=color;
        N=mat3(modelMatrix)*normal;
        gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
      }`,
    fragmentShader:`
      varying vec3 N,P,dye;
      uniform vec3 lamps[${LAMPS}];
      uniform float power[${LAMPS}];
      uniform float dusk;
      void main(){
        vec3 n=normalize(N),v=normalize(cameraPosition-P);
        vec3 col=dye*(.67+.26*n.y+.16*max(0.,dot(n,v)));
        col+=vec3(.22,.24,.23)*pow(1.-abs(dot(n,v)),3.)*(.6+.36*n.y);
        col*=mix(vec3(1.),vec3(.46,.5,.68),dusk);
        for(int i=0;i<${LAMPS};i++){
          vec3 l=lamps[i]-P;
          col+=power[i]*dye*vec3(1.,.6,.28)*max(0.,dot(normalize(l),n))/(.35+dot(l,l))*(1.-smoothstep(3.,5.,length(l)));
        }
        float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
        gl_FragColor=vec4(col*(.94+.12*grain),1.);
      }`
  })

// Local forward is -Z. Pivot the flight feathers at the shoulder and sweep
// them back over the coverts when the bird folds its wings.
export function robin(){
  const plumage=plush()
  function pivot(parent,x=0,y=0,z=0){
    const g=new T.Group()
    g.position.set(x,y,z)
    if(parent)parent.add(g)
    return g
  }
  function add(group,geo,tint,x,y,z,rx=0,ry=0,rz=0){
    geo.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x,y,z)
    const col=new T.Color(tint).convertLinearToSRGB()
    const rgb=new Float32Array(geo.attributes.position.count*3)
    const p=geo.attributes.position
    for(let i=0;i<p.count;i++){
      const dye=col.clone()
      if(tint===plume){
        // Feather the soft orange bib into the grey mantle and buff belly.
        const x=p.getX(i), y=p.getY(i), z=p.getZ(i)
        const fluffs=.0012*Math.sin(x*571+y*472)+.001*Math.sin(y*980-z*621)
        const chest=group===body
        const bib=chest?-z+.46*y+fluffs:-z-.56*y+fluffs
        if(chest)dye.lerp(cream,T.MathUtils.smoothstep(-y,.006,.025))
        dye.lerp(orange,T.MathUtils.smoothstep(bib,chest?.012:.003,chest?.042:.022))
      }
      dye.toArray(rgb,i*3)
    }
    geo.setAttribute('color',new T.BufferAttribute(rgb,3))
    ;(group.userData.parts??=[]).push(geo)
  }
  function oval(g,c,x,y,z,w,h,d,rx=0,ry=0,rz=0){
    add(g,new T.SphereGeometry(1,20,14).scale(w,h,d),c,x,y,z,rx,ry,rz)
  }
  const root=pivot(), body=pivot(root,0,.061,0), head=pivot(body,0,.039,-.027)
  root.name="Robin"
  const bill=pivot(head,0,-.003,-.032), tail=pivot(body,0,.008,.047)
  const ash=0x645145, walnut=0x422e27, charcoal=0x20181a
  const plume=0x6c584b
  const orange=new T.Color(0xff7827).convertLinearToSRGB(),cream=new T.Color(0xffebca).convertLinearToSRGB()
  oval(body,plume,0,0,-.002,.049,.058,.073,-.11)
  oval(head,plume,0,.001,-.004,.044,.042,.05)
  add(head,new T.ConeGeometry(.008,.031,10),charcoal,0,0,-.061,-Math.PI/2)
  add(bill,new T.ConeGeometry(.006,.028,10),0x4d2d1a,0,-.004,-.028,-Math.PI/2)
  for(let i=-3;i<=3;i++)oval(tail,i%2?ash:walnut,.005*i,0,.037,.008,.003,.049,-.12,.066*i)
  const wings=[],eyes=[]
  for(const s of [-1,1]){
    const eye=pivot(head,s*.034,.008,-.027)
    eyes.push(eye)
    oval(eye,0xfac185,0,0,0,.0101,.0101,.0101)
    oval(eye,0x100e12,s*.001,.001,-.001,.0099,.0099,.0099)
    oval(eye,0xffffff,s*.006,.005,-.007,.0025,.0025,.0025)
    oval(root,0x684133,s*.015,.016,0,.0023,.02,.0026,.18)
    for(const i of [-1,1])oval(root,walnut,s*.015+i*.002,0,-.004,.0018,.002,.012,.02,-.31*i)
    oval(body,0x4f3e37,s*.036,.008,.021,.016,.031,.056,-.29)
    const wing=pivot(body,s*.039,.015,-.008)
    wings.push({s,wing})
    for(let i=0;i<10;i++){
      const t=i/9,span=.14-.061*t
      const feather=pivot(wing)
      feather.rotation.y=-s*(.056+.88*t)
      oval(feather,i%2?0x59433b:0x443637,s*span*.49,.002*t,0,span*.52,.004,.011)
      oval(feather,0xa28a74,s*span*.30,.003+.002*t,.005,span*.15,.002,.004)
    }
    oval(wing,ash,s*.032,.006,.013,.054,.014,.032,0,-s*.37)
  }
  root.traverse(group=>{
    if(!group.userData.parts)return
    group.add(new T.Mesh(mergeGeometries(group.userData.parts),plumage))
    delete group.userData.parts
  })
  function pose(t,flight,chirp){
    const wave=Math.sin(t*48)
    for(const {s,wing} of wings){
      wing.rotation.order='YZX'
      wing.rotation.y=-s*1.22*(1-flight)
      wing.rotation.z=s*(-.29*(1-flight)+flight*(.24+.94*wave))
      wing.rotation.x=-.36*(1-flight)
      wing.scale.x=.75+.25*flight
    }
    body.rotation.x=.36*flight+.043*Math.sin(t*6)
    head.rotation.set(.12-.47*flight+.14*chirp,.23*Math.sin(6*t),.25*Math.sin(4*t)*(1-flight))
    bill.rotation.x=.085-.41*chirp
    tail.rotation.x=.12+.1*Math.sin(t*8)
    for(const eye of eyes)eye.scale.y=1-.96*Math.exp(-((t-7.25)**2)/.002)
  }
  return {root,pose}
}
