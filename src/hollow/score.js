// An original music-box phrase. Render once into a small mono buffer so
// a player enabling sound half way through hears the correct part of the cue.
export const sampleRate=24000
export function score(length){
  const samples=new Float32Array(Math.round(length*sampleRate))
  const {sin,exp,PI}=Math
  const tau=2*PI
  function mix(start,duration,voice){
    const first=Math.round(start*sampleRate)
    const count=Math.min(Math.round(duration*sampleRate),samples.length-first)
    for(let i=0;i<count;i++)samples[first+i]+=voice(i/sampleRate,i/count)
  }
  // Suspended strings under the chimes.
  for(const [at,tones] of [[0,[50,57,64]],[2.54,[47,54,62]],[5.16,[43,50,59]],[7.85,[45,52,61]],[10.45,[50,57,66]]]){
    for(const tone of tones){
      const w=tau*440*2**((tone-69)/12)
      mix(at,3.8,(t,u)=>{
        const p=w*t+.077*sin(26*t)
        return .032*sin(PI*u)**1.6*(sin(p)+.45*sin(1.004*p)+.18*sin(2*p)+.1*sin(3*p))
      })
    }
  }
  const phrase=[
    [.38,74,1],[1.04,81,.84],[1.95,78,.88],[2.32,76,.55],[2.99,74,.88],
    [4.28,71,.65],[4.96,74,.67],[5.39,78,.64],[5.87,81,.87],
    [7.12,79,.62],[7.66,78,.62],[8.44,76,.63],[9.33,73,.72],
    [9.84,76,.62],[10.17,78,.73],[10.68,74,.9],[11.22,81,.54],[11.97,86,.45]
  ]
  for(const [at,note,gain] of phrase){
    const w=tau*440*2**((note-69)/12)
    mix(at,2.75,t=>{
      const phase=t*w
      const body=sin(phase)+.27*sin(phase*1.003)+.26*sin(.5*phase)
      const attack=.29*sin(2.015*phase)+.16*sin(3.97*phase)+.12*sin(5.2*phase)
      return .147*gain*(1-exp(-130*t))*(body*exp(-2.63*t)+attack*exp(-10*t))
    })
  }
  // The answering whistles are timed to the beak, followed by a distant call.
  for(const [at,from,to,duration,level] of [
    [6.39,2480,3690,.133,.054],[6.66,3490,2410,.153,.047],
    [8.03,2240,3290,.153,.052],[11.06,2750,3670,.112,.02],[11.27,3560,2530,.175,.018]
  ]){
    mix(at,duration,(t,u)=>{
      const p=tau*t*(from+.5*(to-from)*u)+1.23*sin(36*PI*t)
      return level*(sin(p)+.09*sin(2*p))*sin(PI*u)**1.3
    })
  }
  // Short, diffuse tails.
  for(const [delay,gain] of [[.069,.13],[.117,.14],[.256,.12],[.353,.089]]){
    const d=Math.round(delay*sampleRate)
    for(let i=d;i<samples.length;i++)samples[i]+=samples[i-d]*gain
  }
  let seed=781,wind=0,rustle=0
  for(let i=0;i<samples.length;i++){
    const t=i/sampleRate
    const noise=((seed=(1664525*seed+1013904223)>>>0)/2147483648)-1
    wind+=.032*(noise-wind)
    rustle+=.31*(noise-rustle)
    const wingbeat=(.5+.5*sin(48*t))**2
    const flutter=exp(-((t-5.65)**2)/.19)+exp(-((t-9.57)**2)/.145)
    samples[i]+=.065*wind+.003*noise+.066*flutter*wingbeat*(rustle-wind)
    samples[i]*=Math.min(1,t*4,(length-t)*1.32)
  }
  return samples
}
