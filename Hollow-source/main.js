import {sampleRate} from './score.js'
import {opening,duration} from './intro.js'
import {player} from './player.js'
import * as T from 'three'
import { forest } from './forest.js'
import { uniforms,atmosphere } from './light.js'

const $=id=>document.getElementById(id)
function ambience(intro){
  const ctx=new AudioContext(), volume=ctx.createGain()
  volume.gain.value=0
  volume.connect(ctx.destination)
  const buf=ctx.createBuffer(1,ctx.sampleRate*6,ctx.sampleRate)
  const samples=buf.getChannelData(0)
  for(let i=0;i<samples.length;i++)samples[i]=Math.random()*2-1
  for(const [hz,level,rate] of [[120,.38,.06],[634,.055,.14],[2800,.017,.09]]){
    const source=ctx.createBufferSource(),filter=ctx.createBiquadFilter(),gain=ctx.createGain()
    source.buffer=buf;source.loop=true
    filter.type='bandpass';filter.frequency.value=hz
    gain.gain.value=level
    const mod=ctx.createOscillator(),depth=ctx.createGain()
    mod.frequency.value=rate;depth.gain.value=level*.64
    mod.connect(depth).connect(gain.gain);mod.start()
    source.connect(filter).connect(gain).connect(volume);source.start()
  }
  let song,voice,fade
  function stopScore(){
    if(!voice)return
    const now=ctx.currentTime
    fade.gain.setTargetAtTime(0,now,.055)
    voice.stop(now+.35)
    voice=null
  }
  function startScore(){
    if(!intro.active || document.hidden)return
    if(!song){
      const bytes=Uint8Array.from(atob(files.music),s=>s.charCodeAt(0))
      const pcm=new DataView(bytes.buffer)
      song=ctx.createBuffer(1,bytes.length/2,sampleRate)
      const out=song.getChannelData(0)
      for(let i=0;i<out.length;i++)out[i]=pcm.getInt16(i*2,true)/32768
    }
    fade=ctx.createGain()
    fade.gain.value=0
    fade.gain.setTargetAtTime(1,ctx.currentTime,.055)
    voice=ctx.createBufferSource()
    voice.buffer=song
    voice.connect(fade).connect(volume)
    voice.start(0,intro.time)
  }
  let enabled=false
  intro.stopSound=stopScore
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){
      stopScore()
      ctx.suspend()
    }else if(enabled){
      ctx.resume()
      startScore()
    }
  })
  return play=>{
    enabled=play
    ctx.resume()
    volume.gain.setTargetAtTime(+play,ctx.currentTime,.15)
    if(play)startScore()
    else stopScore()
  }
}
function input(canvas,actor,intro){
  let music,muted=true, yaw=innerWidth/innerHeight<.78?-.35:0,pitch=-.139
  $('sound').onclick=()=>{
    music??=ambience(intro)
    muted=!muted;music(!muted)
    $('sound').setAttribute('aria-pressed',String(!muted))
  }
  $('view').onclick=()=>{
    const third=actor.toggle()
    $('view').setAttribute('aria-pressed',String(third))
    const name=third?'Switch to first person':'Switch to third person'
    $('view').title=name+' (V)'
    $('view').setAttribute('aria-label',name)
    pitch=third?-.139:-.048
  }
  let keys=new Set(),look,move,strafe=0,walk=0
  const hideTips=()=>$('tips').classList.add('hide')
  if(matchMedia('(pointer:coarse)').matches)$('tips').innerHTML='<span>Left thumb to walk</span><span>Right thumb to look</span>'
  window.addEventListener('keydown',e=>{
    if(intro.active && e.code!=='KeyM'){
      if(e.code==='Space' && e.target===$('sound'))return
      if(['Space','Escape','KeyW','KeyA','KeyS','KeyD','KeyV'].includes(e.code)){
        e.preventDefault()
        intro.skip()
      }else return
    }
    keys.add(e.code)
    if(e.repeat)return
    if(e.code==='KeyH')$('ui').classList.toggle('hide')
    if(e.code==='KeyV')$('view').click()
    if(e.code==='KeyM')$('sound').click()
    if(['KeyW','KeyA','KeyS','KeyD'].includes(e.code)||e.code.startsWith('Arrow'))hideTips()
  })
  window.addEventListener('keyup',e=>keys.delete(e.code))
  function release(e){
    if(e.pointerId===look?.id)look=null
    if(e.pointerId===move?.id){
      move=null;strafe=walk=0
      $('stick').style.display='none'
    }
  }
  canvas.onpointerdown=e=>{
    if(intro.active)return
    canvas.setPointerCapture(e.pointerId)
    const p={id:e.pointerId,x:e.clientX,y:e.clientY}
    if(e.pointerType==='touch' && p.x<innerWidth*.5){
      move=p
      Object.assign($('stick').style,{display:'block',left:p.x-50+'px',top:p.y-50+'px'})
      $('stick').firstChild.style.transform=''
    }else look=p
  }
  canvas.onpointermove=e=>{
    if(e.pointerId===look?.id){
      yaw-=(e.clientX-look.x)*.004
      pitch-=(e.clientY-look.y)*.004
      look.x=e.clientX;look.y=e.clientY
      hideTips()
    }
    if(e.pointerId===move?.id){
      const x=e.clientX-move.x,y=e.clientY-move.y,d=Math.max(35,Math.hypot(x,y))
      strafe=x/d;walk=-y/d
      $('stick').firstChild.style.transform='translate('+strafe*34+'px,'+(-walk*34)+'px)'
      hideTips()
    }
  }
  canvas.onlostpointercapture=release
  window.onblur=()=>{keys.clear();look=move=null;strafe=walk=0;$('stick').style.display='none'}
  const ruler=$('ruler')
  const names=['N','NE','E','SE','S','SW','W','NW']
  for(let i=-9;i<=81;i++){
    const el=document.createElement(i%9?'i':'b')
    if(i%9===0)el.textContent=names[(i/9+8)%8]
    if(i%3===0)el.className='long'
    el.style.left=i*19+'px'
    ruler.appendChild(el)
  }
  const key=name=>Number(keys.has(name))
  return dt=>{
    yaw+=dt*1.44*(key('ArrowLeft')-key('ArrowRight'))
    pitch=T.MathUtils.clamp(pitch+dt*(key('ArrowUp')-key('ArrowDown')),actor.third?-1.15:-1.37,actor.third?.54:1.37)
    const forward=key('KeyW')-key('KeyS')+walk
    const side=key('KeyD')-key('KeyA')+strafe
    actor.update(dt,yaw,pitch,side,forward,key('ShiftLeft')||key('ShiftRight'))
    const degrees=T.MathUtils.euclideanModulo(-yaw*180/Math.PI,360)
    ruler.style.transform='translateX('+(-degrees*3.8)+'px)'
  }
}
async function run(){
  const renderer=new T.WebGLRenderer({antialias:false,powerPreference:'high-performance'})
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(65,1,.035,38)
  document.body.prepend(renderer.domElement)
  const draw=atmosphere(renderer,camera)
  const world=await forest(scene)
  const actor=player(scene,camera,world.blockers)
  const movie=opening(scene,actor,camera)
  const cinema=$('cinema')
  const intro={
    active:true,time:0,
    skip(){
      if(!this.active)return
      this.active=false
      this.stopSound?.()
      movie.finish()
      document.body.classList.remove('opening')
      cinema.hidden=true
    }
  }
  const controls=input(renderer.domElement,actor,intro)
  $('skip').onclick=()=>intro.skip()
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)intro.skip()
  let quality=1,slowFrames=0
  function resize(){
    camera.aspect=innerWidth/innerHeight
    camera.fov=camera.aspect<1?82:65
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(quality*Math.min(devicePixelRatio,1.5,Math.sqrt(2250000/(innerWidth*innerHeight))))
    renderer.setSize(innerWidth,innerHeight)
  }
  resize();window.onresize=resize
  let last=performance.now()
  document.addEventListener('visibilitychange',()=>{last=performance.now()})
  function frame(now){
    if(document.hidden){
      requestAnimationFrame(frame)
      return
    }
    const elapsed=Math.max(0,(now-last)*.001)
    const dt=Math.min(elapsed,.09)
    // Leave startup and shader compilation out of the sustained frame sample.
    if(!document.hidden && quality>.6 && now-last<600){
      slowFrames=dt>.041?slowFrames+1:Math.max(0,slowFrames-2)
      if(slowFrames>34){
        quality*=.8;slowFrames=0;resize()
      }
    }
    last=now
    uniforms.time.value+=intro.active?elapsed:dt
    if(intro.active){
      intro.time+=elapsed
      if(intro.time>=duration)intro.skip()
    }
    controls(dt)
    if(intro.active){
      const t=intro.time
      movie.frame(t)
      const ease=T.MathUtils.smoothstep
      cinema.style.setProperty('--matte',1-ease(t,duration-1,duration))
      cinema.style.setProperty('--title',ease(t,.18,1.34)*(1-ease(t,3.11,4.22)))
      $('skip').style.opacity=.86*(1-ease(t,duration-1.4,duration-.8))
    }
    world.update(camera)
    draw(scene)
    requestAnimationFrame(frame)
  }
  frame(last)
  // Start the clock after the initial shader compilation.
  last=performance.now()
  $('loader').classList.add('hide')
}
run().catch(err=>{console.error(err);$('loader').textContent='Unable to load forest. Check WebGL 2 support.'})
