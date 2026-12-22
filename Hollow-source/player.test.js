import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import {player} from './player.js'
import {height} from './forest.js'
import {opening,duration} from './intro.js'
import {uniforms} from './light.js'
import {score,sampleRate} from './score.js'

function setup(){
  const camera=new T.PerspectiveCamera(65,1.6,.035,38)
  const scene=new T.Scene(),obstacles=[]
  const actor=player(scene,camera,obstacles)
  const girl=scene.getObjectByName('Girl')
  const step=(yaw=0,fwd=0,run=false)=>actor.update(1/60,yaw,-.139,0,fwd,run)
  step()
  return {scene,camera,actor,girl,step,obstacles}
}
test('The orbit frames the entire girl from either side without moving her',()=>{
  const {camera,girl,step}=setup()
  const p=girl.position.clone()
  for(let i=0;i<=24;i++){
    step(i*Math.PI/12)
    camera.updateMatrixWorld()
    assert(girl.visible && girl.position.equals(p))
    for(const h of [0,1.2]){
      const v=p.clone().add(new T.Vector3(0,h,0)).project(camera)
      assert(Math.abs(v.x)<.92&&Math.abs(v.y)<.92)
    }
  }
})
test('Switching to eye height preserves position and walking continues',()=>{
  const {camera,actor,girl,step}=setup()
  const p=girl.position.clone()
  actor.toggle()
  step()
  assert(!girl.visible && p.equals(girl.position))
  assert(Math.abs(camera.position.y-p.y-1.04)<1e-5)
  for(let i=0;i<60;i++)step(0,1)
  assert(Math.abs(girl.position.z-p.z+1.42)<1e-4)
  actor.toggle()
  for(let i=0;i<60;i++)step(0,1,true)
  assert(girl.visible)
  assert(Math.abs(girl.position.z-p.z+4.87)<1e-4)
  assert.equal(girl.position.y,height(girl.position.x,girl.position.z))
})
test('A trunk between the camera and the girl shortens the boom and blocks walking',()=>{
  const {camera,obstacles,girl,step}=setup()
  const p=girl.position.clone()
  const tree={x:p.x+.21,z:p.z+1.39,r:.42,top:Infinity}
  obstacles.push(tree)
  step()
  assert(camera.position.z<tree.z-tree.r)
  step(Math.PI)
  for(let i=0;i<24;i++)step(Math.PI)
  assert(camera.position.z<p.z-2)
  for(let i=0;i<25;i++)step(Math.PI,1,true)
  assert(Math.hypot(girl.position.x-tree.x,girl.position.z-tree.z)>=tree.r-.001)
})

for(const [layout,aspect,yaw,fov] of [['landscape',16/9,0,65],['portrait',390/818,-.35,82]]){
  test(`The robin lands in frame and the last shot matches the ${layout} follow camera`,()=>{
    const {scene,camera,actor,girl,step}=setup()
    camera.aspect=aspect
    camera.fov=fov
    const movie=opening(scene,actor,camera)
    const start=girl.position.clone()
    for(const t of [0,4.3,6.6,8.2,10.9,duration]){
      uniforms.time.value=t
      step(yaw)
      const eye=camera.position.clone(),angle=camera.quaternion.clone()
      movie.frame(t)
      camera.updateMatrixWorld()
      if(t===6.6||t===8.2){
        assert(movie.robin.visible)
        const feet=movie.robin.position.clone().project(camera)
        assert(Math.abs(feet.x)<1 && Math.abs(feet.y)<.8 && Math.abs(feet.z)<1)
        assert(uniforms.focus.value>0)
      }
      if(t===duration){
        assert(camera.position.distanceTo(eye)<1e-6)
        assert(camera.quaternion.angleTo(angle)<1e-6)
        assert.equal(camera.fov,fov)
        assert(!movie.robin.visible)
      }
      assert(girl.position.equals(start))
    }
    movie.finish()
  })
}

test('Skipping the close-up removes the robin, clears focus and restores the camera',()=>{
  const {scene,camera,actor,step}=setup()
  const movie=opening(scene,actor,camera)
  const eye=camera.position.clone()
  movie.frame(7.25)
  assert(movie.robin.visible && uniforms.focus.value>0)
  movie.finish()
  step()
  assert.equal(movie.robin.parent,null)
  assert.equal(uniforms.focus.value,0)
  assert.equal(camera.fov,65)
  assert(camera.position.distanceTo(eye)<1e-6)
})

test('The audio cue spans the opening and fits the PCM range',()=>{
  const samples=score(duration)
  assert.equal(samples.length,Math.round(sampleRate*duration))
  assert(samples.some(s=>Math.abs(s)>.1))
  assert(samples.every(s=>Math.abs(s)<1))
  assert(Math.abs(samples[0])<.001 && Math.abs(samples.at(-1))<.001)
})
