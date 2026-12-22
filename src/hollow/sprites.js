import * as T from 'three'
import { uniforms } from './light.js'

/**
 * One pool of soft round sprites for chimney smoke, bulb halos, snow puffs and
 * the sparkle behind the robin. Drawn after the fog pass and tested against the
 * scene depth, like the snowfall. `glow` 0 covers like smoke, 1 adds light, and
 * 2 adds light in the shape of a four-pointed glint.
 */
export function sprites(depth, size, capacity = 1200) {
  const geometry = new T.BufferGeometry()
  const tint = new Float32Array(capacity * 4)
  const glow = new Float32Array(capacity)
  const attribute = (name, array, n) => {
    const a = new T.BufferAttribute(array, n)
    a.setUsage(T.DynamicDrawUsage)
    geometry.setAttribute(name, a)
    return a
  }
  const position = attribute('position', new Float32Array(capacity * 3), 3)
  const radius = attribute('radius', new Float32Array(capacity), 1)
  const color = attribute('tint', tint, 4)
  const additive = attribute('glow', glow, 1)
  const material = new T.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    transparent: true,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.OneMinusSrcAlphaFactor,
    uniforms: { depth: { value: depth }, resolution: { value: size }, white: uniforms.white },
    vertexShader: `
      attribute float radius,glow;
      attribute vec4 tint;
      uniform vec2 resolution;
      varying vec4 ink;
      varying float light;
      void main(){
        ink=tint;light=glow;
        vec4 eye=viewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*eye;
        // Judged a hand's breadth nearer than they are, so the snow they lie on
        // does not slice them in half.
        vec4 nearer=projectionMatrix*(eye+vec4(0.,0.,min(.22,-eye.z*.5),0.));
        gl_Position.z=nearer.z/nearer.w*gl_Position.w;
        gl_PointSize=min(resolution.y*.6,radius*resolution.y*projectionMatrix[1][1]/max(.2,-eye.z));
      }`,
    fragmentShader: `
      uniform sampler2D depth;
      uniform vec2 resolution;
      uniform float white;
      varying vec4 ink;
      varying float light;
      void main(){
        if(gl_FragCoord.z>texture2D(depth,gl_FragCoord.xy/resolution).r+.00002)discard;
        vec2 d=gl_PointCoord*2.-1.;
        float a=max(0.,1.-dot(d,d));
        a*=a;
        if(light>1.5){
          vec2 q=abs(d);
          vec2 arm=exp(-q.yx*(26.+30.*q))*pow(max(vec2(0.),1.-q),vec2(2.4));
          vec2 k=abs(vec2(d.x+d.y,d.x-d.y))*.7071;
          vec2 small=exp(-k.yx*38.)*pow(max(vec2(0.),1.-k*1.9),vec2(3.));
          a=a*.16+exp(-dot(d,d)*34.)+arm.x+arm.y+.4*(small.x+small.y);
        }
        a*=ink.a*(1.-smoothstep(.2,.8,white));
        gl_FragColor=vec4(ink.rgb*a,a*(1.-min(light,1.)));
      }`,
  })
  const points = new T.Points(geometry, material)
  points.frustumCulled = false
  let count = 0
  return {
    points,
    begin() {
      count = 0
    },
    put(x, y, z, r, red, green, blue, alpha, light = 0) {
      if (count >= capacity || alpha <= 0.002) return
      position.array.set([x, y, z], count * 3)
      radius.array[count] = r
      color.array.set([red, green, blue, alpha], count * 4)
      additive.array[count++] = light
    },
    end() {
      geometry.setDrawRange(0, count)
      position.needsUpdate = radius.needsUpdate = color.needsUpdate = additive.needsUpdate = true
    },
  }
}
