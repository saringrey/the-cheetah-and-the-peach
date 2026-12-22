import * as T from 'three'
const LAMPS=7 // matches light.js; importing it would be circular

// World-space flakes wrap at the edges of a camera-centred volume. Draw
// after the fog pass so a flake in front of empty sky still catches light.
export function snowfall(depth,uniforms,size){
  const count=46000
  let seed=821
  const random=()=>((seed=(1664525*seed+1013904223)>>>0)/4294967296)
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(Float32Array.from({length:count*3},random),3))
  const material=new T.ShaderMaterial({
    depthTest:false,depthWrite:false,transparent:true,
    uniforms:{...uniforms,depth:{value:depth},resolution:{value:size}},
    vertexShader:`
      uniform vec2 resolution;
      uniform vec3 lamps[${LAMPS}];
      uniform float power[${LAMPS}];
      uniform float time,dusk,storm,white,snowBoost;
      uniform vec3 wind,blown;
      varying vec4 snow;
      varying vec3 streak;
      varying float softness;
      void main(){
        vec3 box=vec3(24.,14.,24.);
        float seed=position.x*358.5+position.y*251.;
        float weight=fract(seed);
        vec3 world=position*box;
        world.x+=.175*time+.37*sin(time*.79+seed)+.12*sin(time*1.72+position.z*70.);
        world.z+=.23*cos(seed*.37+time*.83)+.065*time;
        world.y-=time*(.34+weight*.52)+.1*cos(seed+time);
        float carried=.7+.6*weight;
        world+=blown*carried;
        // Gusts curl as they go.
        world.x+=storm*.3*sin(time*2.1+world.z*.9+seed*.02);
        world.y+=storm*.22*sin(time*1.7+world.x*.8+seed*.03);
        vec3 delta=mod(world-cameraPosition+box*.5,box)-box*.5;
        vec3 p=delta+cameraPosition;
        float radius=length(delta);
        vec4 eye=viewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*eye;
        float magnification=resolution.y*projectionMatrix[1][1]*.5;
        float diameter=(.01+.019*weight*weight)*(1.+.52*snowBoost);
        softness=1.-smoothstep(.3,1.95,radius);
        float projected=diameter*magnification/max(.24,-eye.z);
        gl_PointSize=clamp(projected*(1.+softness*.85),1.55,resolution.y*mix(.038+.012*snowBoost,.022,storm));
        // What the eye would smear together in a fortieth of a second.
        vec3 going=vec3(.175,-.34-weight*.52,.065)+wind*carried;
        vec4 tail=projectionMatrix*viewMatrix*vec4(p-going*mix(.008,.026,storm),1.);
        vec2 smear=(gl_Position.xy/gl_Position.w-tail.xy/max(.05,tail.w))*resolution*.5;
        float thick=gl_PointSize;
        float span=clamp(length(smear),0.,resolution.y*.075);
        gl_PointSize=thick+span;
        streak=vec3(normalize(smear+vec2(.0001,0.)),thick/gl_PointSize);
        float a=(1.-smoothstep(4.+3.*snowBoost,11.8+4.*snowBoost,radius))*(1.-smoothstep(5.,6.95,abs(delta.y)));
        a*=(.91+.22*snowBoost)*smoothstep(.12,.64,radius)*clamp(projected*.72,.28,1.);
        a*=1.-white;
        a*=mix(.68+.28*storm+.2*snowBoost,1.,streak.z);
        vec3 color=vec3(.92,.96,1.)*mix(vec3(1.),vec3(.7,.8,.99),dusk);
        float lampWarm=0.;
        for(int i=0;i<${LAMPS};i++){
          float glow=1.-smoothstep(.25,2.4+snowBoost*.9,distance(p,lamps[i]));
          color+=power[i]*glow*vec3(.68,.22,-.12);
          lampWarm+=power[i]*glow;
        }
        // Crystalline tumbling glint as individual flakes catch lantern & hearth light.
        float tumble=pow(max(0.,sin(time*(3.6+weight*5.4)+seed*11.7)),14.);
        float crystalGlint=tumble*(.24+.52*snowBoost+lampWarm*.65);
        color+=mix(vec3(.88,.96,1.),vec3(1.,.86,.56),clamp(lampWarm,0.,1.))*crystalGlint;
        snow=vec4(color,min(1.,a*(1.+crystalGlint*.35)));
      }`,
    fragmentShader:`
      varying vec4 snow;
      varying float softness;
      varying vec3 streak;
      uniform sampler2D depth;
      uniform vec2 resolution;
      void main(){
        if(gl_FragCoord.z>texture2D(depth,gl_FragCoord.xy/resolution).r) discard;
        vec2 q=(gl_PointCoord-.5)*vec2(2.,-2.);
        float along=dot(q,streak.xy), across=dot(q,vec2(-streak.y,streak.x));
        vec2 d=vec2(max(abs(along)-(1.-streak.z),0.),across)/streak.z;
        // Thin out behind, like a real flake caught mid-flight.
        d.y*=1.+(1.-streak.z)*.9*(.5-.5*along);
        float a=1.-smoothstep(0.,.95,dot(d,d));
        a*=mix(1.,smoothstep(-1.,.7,along),1.-streak.z);
        gl_FragColor=vec4(snow.rgb,snow.a*a*(1.-.68*softness));
      }`
  })
  const flakes=new T.Points(geometry,material)
  flakes.frustumCulled=false
  return flakes
}
