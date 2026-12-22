import * as T from 'three'
import {makeGirl} from './girl.js'
import {height} from './forest.js'
import {uniforms} from './light.js'

const {sin,cos,hypot,atan2}=Math
const {clamp,damp,lerp}=T.MathUtils

// Sweep the boom from the shoulder to the desired eye, retracting instantly
// for obstacles. Only the return is damped so an orbit cannot cross a trunk.
function clearance(origin,boom,obstacles){
  let limit=1
  const dx=boom.x,dz=boom.z,a=dx*dx+dz*dz
  for(const {x,z,r,top} of obstacles){
    const ox=origin.x-x,oz=origin.z-z
    if(Math.abs(ox)>5||Math.abs(oz)>5)continue
    const b=ox*dx+oz*dz,c=ox*ox+oz*oz-(r+.06)**2
    const det=b*b-a*c
    if(b>=0||det<0)continue
    const t=Math.max(0,(-b-Math.sqrt(det))/a)
    if(t<limit && origin.y+boom.y*t<top+.13)limit=t
  }
  for(let i=1;i<=20;i++){
    const t=limit*i/20
    if(origin.y+boom.y*t<height(origin.x+dx*t,origin.z+dz*t)+.16)return Math.max(0,t-.05)
  }
  return limit
}

export function player(scene,camera,obstacles){
  const {root,pose,feet,greet}=makeGirl()
  scene.add(root)
  const p=root.position
  p.set(-.58,height(-.58,-1.95),-1.95)
  root.rotation.y=-.135
  const origin=new T.Vector3(),boom=new T.Vector3()
  let phase=0,walking=0,run=0,follow=1,eyeY=p.y
  let third=true
  const localFloor=(x,z)=>{
    const c=cos(root.rotation.y),s=sin(root.rotation.y)
    return height(p.x+c*x+s*z,p.z-s*x+c*z)-p.y
  }
  function update(dt,yaw,pitch,side,forward,fast){
    const s=sin(yaw),c=cos(yaw)
    const speed=dt*(fast?3.45:1.42)/Math.max(1,hypot(side,forward))
    const oldX=p.x,oldZ=p.z
    if(side||forward){
      p.x+=(side*c-forward*s)*speed
      p.z-=(side*s+forward*c)*speed
      for(const {x,z,r} of obstacles){
        const dx=p.x-x,dz=p.z-z
        if(dx*dx+dz*dz>=r*r)continue
        const push=r/Math.max(.0001,hypot(dx,dz))-1
        p.x+=dx*push;p.z+=dz*push
      }
      p.x=clamp(p.x,-46,46)
      p.z=clamp(p.z,-46,46)
    }
    const dx=p.x-oldX,dz=p.z-oldZ
    const distance=hypot(dx,dz)
    if(distance>.0001){
      const turn=atan2(-dx,-dz)-root.rotation.y
      root.rotation.y+=damp(0,atan2(sin(turn),cos(turn)),14,dt)
    }
    p.y=height(p.x,p.z)
    eyeY=damp(eyeY,p.y,16,dt)
    run=damp(run,fast&&distance>0?1:0,7,dt)
    walking=damp(walking,Math.min(1,distance/Math.max(.001,dt)),16,dt)
    phase+=distance*2*Math.PI/lerp(.93,1.61,run)
    pose(uniforms.time.value,phase,walking,run,localFloor)
    uniforms.walker.value.copy(p)
    for(let i=0;i<2;i++){
      uniforms.footprints.value[i].copy(feet[i]).applyQuaternion(root.quaternion).add(p)
    }

    origin.set(p.x,eyeY+1.04,p.z)
    camera.rotation.set(pitch,yaw,0,'YXZ')
    if(third){
      const portrait=camera.aspect<.85
      boom.set(portrait?.135:.49,0,portrait?1.98:2.36).applyQuaternion(camera.quaternion)
      const limit=clearance(origin,boom,obstacles)
      follow=Math.min(limit,damp(follow,limit,7,dt))
      camera.position.copy(origin).addScaledVector(boom,follow)
    }else{
      camera.position.copy(origin)
      camera.position.y+=walking*.014*sin(2*phase)
      root.rotation.y=yaw
    }
    root.visible=third&&follow>.23
    uniforms.follow.value=root.visible?1:0
  }
  function toggle(){
    third=!third
    follow=1
    return third
  }
  return {update,toggle,greet,get third(){return third}}
}
