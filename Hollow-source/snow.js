import * as T from 'three'

// World-space flakes wrap at the edges of a camera-centred volume. Draw
// after the fog pass so a flake in front of empty sky still catches light.
export function snowfall(depth,uniforms,size){
  const count=31500
  let seed=821
  const random=()=>((seed=(1664525*seed+1013904223)>>>0)/4294967296)
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(Float32Array.from({length:count*3},random),3))
  const material=new T.ShaderMaterial({
    depthTest:false,depthWrite:false,transparent:true,
    uniforms:{...uniforms,depth:{value:depth},resolution:{value:size}},
    vertexShader:`
      uniform vec2 resolution;
      uniform vec3 lamps[4];
      uniform float time;
      varying vec4 snow;
      varying float softness;
      void main(){
        vec3 box=vec3(24.,14.,24.);
        float seed=position.x*358.5+position.y*251.;
        float weight=fract(seed);
        vec3 world=position*box;
        world.x+=.175*time+.37*sin(time*.79+seed)+.12*sin(time*1.72+position.z*70.);
        world.z+=.23*cos(seed*.37+time*.83)+.065*time;
        world.y-=time*(.34+weight*.52)+.1*cos(seed+time);
        vec3 delta=mod(world-cameraPosition+box*.5,box)-box*.5;
        vec3 p=delta+cameraPosition;
        float radius=length(delta);
        vec4 eye=viewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*eye;
        float magnification=resolution.y*projectionMatrix[1][1]*.5;
        float diameter=.01+.018*weight*weight;
        softness=1.-smoothstep(.3,1.95,radius);
        float projected=diameter*magnification/max(.24,-eye.z);
        gl_PointSize=clamp(projected*(1.+softness*.8),1.45,resolution.y*.047);
        float a=(1.-smoothstep(4.,11.8,radius))*(1.-smoothstep(5.,6.95,abs(delta.y)));
        a*=.91*smoothstep(.14,.68,radius)*clamp(projected*.67,.25,1.);
        vec3 color=vec3(.88,.94,.99);
        for(int i=0;i<4;i++){
          float glow=1.-smoothstep(.25,1.85,distance(p,lamps[i]));
          color+=glow*vec3(.56,.09,-.21);
        }
        snow=vec4(color,a);
      }`,
    fragmentShader:`
      varying vec4 snow;
      varying float softness;
      uniform sampler2D depth;
      uniform vec2 resolution;
      void main(){
        if(gl_FragCoord.z>texture2D(depth,gl_FragCoord.xy/resolution).r) discard;
        vec2 d=(gl_PointCoord-.5)*vec2(2.1,1.92);
        float a=1.-smoothstep(.04,.95,dot(d,d));
        gl_FragColor=vec4(snow.rgb,snow.a*a*(1.-.68*softness));
      }`
  })
  const flakes=new T.Points(geometry,material)
  flakes.frustumCulled=false
  return flakes
}
