import * as T from 'three'
import {makeGirl,strideLength} from './girl.js'
import {height} from './forest.js'
import {uniforms} from './light.js'

const {sin,cos,hypot,atan2}=Math
const {clamp,damp}=T.MathUtils
const EYE=1.36

// Sweep the boom from the shoulder to the desired eye, retracting instantly
// for obstacles. Only the return is damped so an orbit cannot cross a trunk.
function clearance(origin,boom,obstacles,floor){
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
    if(origin.y+boom.y*t<floor(origin.x+dx*t,origin.z+dz*t)+.16)return Math.max(0,t-.05)
  }
  return limit
}

/** @param floor what the camera must stay above: the top of the snow */
export function player(scene,camera,obstacles,floor=height){
  const {root,pose,feet,pitch:soles,greet,wave,fill}=makeGirl()
  scene.add(root)
  const p=root.position
  const origin=new T.Vector3(),boom=new T.Vector3()
  const going=new T.Vector2()
  let phase=0,walking=0,run=0,turn=0,follow=1,eyeY=p.y
  const localFloor=(x,z)=>{
    const c=cos(root.rotation.y),s=sin(root.rotation.y)
    return height(p.x+c*x+s*z,p.z-s*x+c*z)-p.y
  }
  // Pose her where she is. The ankles go to the snow, which keeps the holes.
  function stand(phase,walking,run,gait){
    pose(uniforms.time.value,phase,walking,run,localFloor,gait)
    uniforms.walker.value.copy(p)
    for(let i=0;i<2;i++){
      uniforms.footprints.value[i].copy(feet[i]).applyQuaternion(root.quaternion).add(p)
    }
  }
  function place(x,z,angle){
    p.set(x,height(x,z),z)
    root.rotation.y=angle
    phase=walking=run=turn=0
    going.set(0,0)
    follow=1;eyeY=p.y
  }
  // Returns the foot that has just come down, or -1. `keep` may hold her back.
  function update(dt,yaw,pitch,side,forward,{pace=1.1,hurry=0,wade=0,wind=0,keep}={}){
    const beat=Math.floor(phase/Math.PI)
    const s=sin(yaw),c=cos(yaw)
    // She has weight: it takes her a moment to get going, to turn and to stop.
    const full=pace/Math.max(1,hypot(side,forward))
    const wishX=(side*c-forward*s)*full, wishZ=-(side*s+forward*c)*full
    const grip=hypot(wishX,wishZ)>.05?4.2:6.5
    going.x=damp(going.x,wishX,grip,dt);going.y=damp(going.y,wishZ,grip,dt)
    if(!side&&!forward&&going.length()<.04)going.set(0,0)
    const oldX=p.x,oldZ=p.z
    if(going.x||going.y){
      // Each step pushes off and then carries: a hint of surge twice a cycle.
      const surge=dt*(1+.07*walking*cos(2*phase+.5))
      p.x+=going.x*surge
      p.z+=going.y*surge
      for(const {x,z,r} of obstacles){
        const dx=p.x-x,dz=p.z-z
        if(dx*dx+dz*dz>=r*r)continue
        const push=r/Math.max(.0001,hypot(dx,dz))-1
        p.x+=dx*push;p.z+=dz*push
      }
      keep?.(p)
    }
    const dx=p.x-oldX,dz=p.z-oldZ
    const distance=hypot(dx,dz), speed=distance/Math.max(.001,dt)
    let swerve=0
    if(speed>.06){
      const off=atan2(-dx,-dz)-root.rotation.y
      swerve=atan2(sin(off),cos(off))
      root.rotation.y+=damp(0,swerve,7.5,dt)
    }
    turn=damp(turn,clamp(swerve*1.6,-1,1),5,dt)
    p.y=height(p.x,p.z)
    eyeY=damp(eyeY,p.y,9,dt)
    run=damp(run,hurry*clamp((speed-1.5)/1.6,0,1),4,dt)
    walking=damp(walking,clamp(speed/.42,0,1),speed>.06?9:6,dt)
    const stride=strideLength(Math.max(.55,speed))
    phase+=distance*2*Math.PI/stride
    stand(phase,walking,run,{stride,wade,wind,turn})

    origin.set(p.x,eyeY+EYE,p.z)
    camera.rotation.set(pitch,yaw,0,'YXZ')
    const portrait=camera.aspect<.85
    boom.set(portrait?.135:.46,0,portrait?2.6:3.25).applyQuaternion(camera.quaternion)
    const limit=clearance(origin,boom,obstacles,floor)
    follow=Math.min(limit,damp(follow,limit,7,dt))
    camera.position.copy(origin).addScaledVector(boom,follow)
    root.visible=follow>.23
    uniforms.follow.value=root.visible?1:0
    const now=Math.floor(phase/Math.PI)
    return now===beat?-1:now%2
  }
  return {root,feet,soles,update,place,greet,wave,stand,fill}
}
