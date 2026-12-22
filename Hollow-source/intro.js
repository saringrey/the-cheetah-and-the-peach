import * as T from 'three'
import {robin} from './robin.js'
import {uniforms} from './light.js'

const {lerp,smoothstep}=T.MathUtils
const v=(...p)=>new T.Vector3(...p)
export const duration=13.6
const closeCut=4.45, returnCut=9.8

// Each shot is sampled from elapsed time. The controller first computes its
// normal camera and idle pose, then this sequence temporarily overrides them.
export function opening(scene,actor,camera){
  const bird=robin()
  scene.add(bird.root)
  const target=v(),gameEye=v()
  const gameAngle=new T.Quaternion()
  const approach=new T.CubicBezierCurve3(v(1.14,.66,-1.84),v(.38,-.06,-.7),v(.18,.28,-.25),v())
  const departure=new T.CubicBezierCurve3(v(),v(.22,1.42,-1.95),v(2.25,.37,-4.4),v(.1,2.44,-11.4))
  function frame(t){
    const portrait=camera.aspect<.85
    const pos=uniforms.walker.value
    const arm=smoothstep(t,3.81,5.48)*(1-smoothstep(t,9.86,11.46))
    const gaze=smoothstep(t,3.45,5.95)*(1-smoothstep(t,10.55,11.98))
    const tilt=.52*Math.sin(t*3.3)+smoothstep(t,8.96,9.55)-.75*Math.exp(-(((t-6.04)*7)**2))
    const hand=actor.greet(arm,gaze,tilt)
    const landing=smoothstep(t,4.48,5.98)
    const leaving=T.MathUtils.clamp((t-9.37)/3.1,0,1)
    const flight=1-smoothstep(t,5.91,6.21)+smoothstep(t,9.08,9.44)
    const chirp=Math.max(0,Math.sin((t-6.38)*22))*Number(t>6.38&&t<6.93||t>8.02&&t<8.3)
    bird.root.visible=t>=closeCut && t<12.42
    bird.pose(t,flight,chirp)
    bird.root.position.copy(hand)
    if(leaving>0){
      bird.root.position.add(departure.getPoint(leaving))
      bird.root.position.y+=.12*Math.sin(18*leaving)
    }else{
      bird.root.position.add(approach.getPoint(landing))
    }
    bird.root.rotation.y=2.56-.16*Math.sin(t*4)-2.9*smoothstep(t,8.78,9.46)+.37*smoothstep(t,10.13,11.1)
    bird.root.scale.setScalar(1.06*(1-smoothstep(t,11.95,12.42)))
    uniforms.focus.value=0
    if(t<closeCut){
      // Float down through the snow toward the first lantern.
      const u=t/closeCut
      camera.position.set(.22-.59*u,2.15-.92*u,2.99-1.52*u)
      target.set(portrait?.15:-.13,1.47-.79*u,-3.1)
      camera.lookAt(target)
      camera.fov=(portrait?74:51)-3*u
    }else if(t<returnCut){
      // Slow push toward the pair as the two look at each other.
      const u=smoothstep(t,closeCut,returnCut)
      camera.position.copy(pos).add(v(-.58+.22*u,1.098-.065*u,-.981+.104*u))
      target.copy(pos).add(v(.072,.947+.035*u,-.127))
      camera.lookAt(target)
      camera.fov=Math.max(39,2*Math.atan(.411/camera.aspect)*180/Math.PI)
      uniforms.focus.value=camera.position.distanceTo(target)+.065
    }else{
      // Match the follow camera's actual transform to avoid a jump on mobile.
      const u=smoothstep(t,returnCut,duration)
      gameEye.copy(camera.position)
      gameAngle.copy(camera.quaternion)
      camera.position.copy(pos).add(v(portrait?.01:-.25,1.26,1.15)).lerp(gameEye,u)
      target.copy(pos).add(v(.48,1.19,-2.15))
      camera.lookAt(target)
      camera.quaternion.slerp(gameAngle,u)
      camera.fov=lerp(portrait?71:53,camera.aspect<1?82:65,u)
    }
    camera.updateProjectionMatrix()
  }
  function finish(){
    scene.remove(bird.root)
    bird.root.traverse(o=>o.geometry?.dispose())
    bird.root.getObjectByProperty('isMesh',true).material.dispose()
    uniforms.focus.value=0
    camera.fov=camera.aspect<1?82:65
    camera.updateProjectionMatrix()
  }
  return {frame,finish,robin:bird.root}
}
