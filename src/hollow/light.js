import * as T from 'three'
import { snowfall } from './snow.js'

export const horizon = 29
/** Four trail lanterns, the porch lantern, and the two cabin windows. */
export const LAMPS = 7
export const uniforms = {
  focus:{value:0}, follow:{value:0},walker:{value:new T.Vector3()}, footprints:{value:[new T.Vector3(),new T.Vector3()]},
  time:{value:0}, cloud:{value:null}, shadow:{value:null},
  lamps:{value: Array.from({length:LAMPS},()=>new T.Vector3(0,-90,0))},
  // 0..1 per lamp, so the walk up can light them one at a time.
  power:{value: new Array(LAMPS).fill(1)},
  // 0 = misty daylight, 1 = blue hour. `mist` scales the fog.
  dusk:{value:0},aurora:{value:0},swell:{value:0}, mist:{value:1},
  // The storm: how strong, the wind now in m/s, and how far it has carried
  // things so far. `white` buries the whole picture in blown snow.
  storm:{value:0}, wind:{value:new T.Vector3()}, blown:{value:new T.Vector3()}, white:{value:0}, snowBoost:{value:0}
}

const vertexShader = `
varying vec3 P, N;
varying vec2 UV;
varying float shade;
uniform float time,storm;
#ifdef SNOWPACK
  uniform sampler2D lie,trod;
  uniform vec4 area;
  // Never quite reaches the ground under the edges, where it must not show.
  float snowTop(vec2 p,float edge){
    vec2 uv=(p-area.xy)*area.zw;
    vec2 land=texture2D(lie,uv).rg, foot=texture2D(trod,uv).rg;
    float deep=land.g*(1.-edge);
    return land.r+deep*(1.-.86*foot.r)+.034*(1.-edge)*smoothstep(.05,.12,land.g)*foot.g*(1.-foot.r)-.05*edge;
  }
#endif
#ifdef BARK
  float rise(vec2 p){
    return sin(p.x*.32+p.y*.11)+sin(p.x*.143-p.y*.27)+.32*sin(.89*p.x+p.y*.28)+.21*sin(.7*p.y+.6*p.x);
  }
  float floorY(vec2 p){
    float z=p.y, x=p.x;
    float path=1.57*sin(.256*z)+.38*sin(.49*z)-.13*z;
    float bank=smoothstep(1.06,8.5,abs(x-path));
    return .21*sin(z*.36)+.21*sin(z*.16)+.036*cos(1.42*x+z*.93)
      +bank*(1.68+.98*rise(p)) + (.018+.068*bank)*rise(p*3.);
  }
#endif
void main(){
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
    m = modelMatrix * instanceMatrix;
  #endif
  vec4 w = m * vec4(position,1.);
  #if defined(BARK) && defined(USE_INSTANCING)
    if(position.y<.7){
      float r=length(position.xz);
      float follow=smoothstep(.29,.86,r)*(1.-smoothstep(.15,.7,position.y));
      w.y+=follow*(floorY(w.xz)-m[3].y-.09);
    }
  #endif
  N = normalize(mat3(m)*normal);
  UV = uv;
  #ifdef SNOWPACK
    vec2 away=abs(position.xz)/7.68;
    float edge=smoothstep(.8,.99,max(away.x,away.y));
    w.y=snowTop(w.xz,edge);
    UV=vec2(edge,0.);
  #endif
  shade = 1.;
  #ifdef GRASS
    shade = uv.y;
  #endif
  #if defined(GRASS) || defined(FIR) || defined(FERN)
    float breeze = sin(time*1.35+w.x*.77+w.z*.53) + .4*sin(time*2.8+w.z*1.8);
    w.x += (.019+.05*storm) * breeze * shade + .05*storm*shade*sin(time*5.3+w.z*2.1+w.y*3.);
  #endif
  P=w.xyz;
  gl_Position=projectionMatrix*viewMatrix*w;
}`

const skyGLSL=`const vec3 lightDir=vec3(-.303,.255,-.918);
const vec3 amber=vec3(1.,.514,.18);
float noiseAt(vec2 p){ return texture2D(cloud,p).r; }
vec3 sky(vec3 ray){
  float a=max(dot(ray,lightDir),0.);
  float upper=smoothstep(0.,.85,ray.y);
  float cloudiness=noiseAt(ray.xz/(max(.0,ray.y)+.24)*.15+time*.001);
  vec3 skyCol=mix(vec3(.534,.646,.663),vec3(.19,.284,.34),upper);
  skyCol+=vec3(.29,.25,.19)*pow(a,9.)+vec3(.222,.203,.17)*pow(a,135.);
  skyCol+=(cloudiness-.5)*.22;
  return skyCol*mix(vec3(1.),vec3(.25,.33,.56),dusk);
}
`

// Work in display RGB throughout this pass. Airlight is evaluated on the same
// ray for both the sky and the scenery so the horizon leaves no visible seam.
const fragmentShader = `
varying vec3 P, N;
varying vec2 UV;
varying float shade;
uniform sampler2D powder,powderN,albedo, bumps, silt, siltN, relief, cloud, shadow;
uniform float follow;
uniform vec3 lamps[${LAMPS}], tint,walker,footprints[2];
uniform float power[${LAMPS}];
uniform float time,dusk,storm;
#ifdef SNOWPACK
  uniform sampler2D lie,trod;
  uniform vec4 area;
  float snowTop(vec2 p){
    vec2 uv=(p-area.xy)*area.zw;
    vec2 land=texture2D(lie,uv).rg, foot=texture2D(trod,uv).rg;
    return land.r+land.g*(1.-.86*foot.r)+.034*smoothstep(.05,.12,land.g)*foot.g*(1.-foot.r);
  }
#endif
${skyGLSL}
vec3 detailNormal(vec3 n, vec3 b, vec2 uv){
  vec3 dx=dFdx(P),dy=dFdy(P);
  vec2 u=dFdx(uv),v=dFdy(uv);
  vec3 c=cross(dy,n),d=cross(n,dx);
  vec3 t=c*u.x+d*v.x, q=c*u.y+d*v.y;
  float f=inversesqrt(max(max(dot(t,t),dot(q,q)),.0000000001));
  return normalize(n*b.z + (t*b.x+q*b.y)*f);
}
void main(){
  vec3 delta=P-cameraPosition;
  float dist=length(delta);
  vec3 ray=delta/dist;
  vec3 color=vec3(0.);


    #if defined(FIR) || defined(BARK)
      // Thin branches between the follow camera and her.
      if(follow>.5 && dist<2.9){
        vec3 axis=walker+vec3(0.,.87,0.)-cameraPosition;
        float t=dot(delta,axis)/dot(axis,axis);
        if(t>0. && t<.96 && length(delta-t*axis)<.13+.34*t)discard;
      }
    #endif
    vec3 n=normalize(N);
    if(!gl_FrontFacing)n=-n;
    vec3 geometric=n;
    vec4 base=texture2D(albedo,UV);
    #if defined(FIR) || defined(FERN)
      if(base.a<.355) discard;
    #endif
    float ao=1.,shine=.05,wet=0.;
    vec3 b=texture2D(bumps,UV).xyz*2.-1.;
    #ifdef GROUND
      vec2 s=P.xz*.32;
      float path=UV.x;
      float patches=noiseAt(P.xz*.22);
      float trail=1.-smoothstep(.63,1.6,path+(patches-.5)*1.26);
      vec2 forest=P.xz*.284;
      base=mix(texture2D(albedo,forest),texture2D(silt,s)*1.59,trail);
      b=mix(texture2D(bumps,forest),texture2D(siltN,s),trail).xyz*2.-1.;
      float basin=texture2D(relief,s).r+.33*(patches-.5)+.17*(noiseAt(P.xz*.07)-.5);
      wet=(1.-smoothstep(.51,.572,basin))*trail;
      b.xy*=mix(.86,.035,wet);
      n=detailNormal(n,b,s);
      n=normalize(mix(n,vec3(0,1,0),wet*.8));
      ao=texture2D(shadow,P.xz/160.+.5).r;
      base.rgb*=mix(.74,1.1,trail)*(.52+patches*.82);
      shine=.23+.21*trail;
    #elif defined(SNOWPACK)
      float e=.02+.004*dist;
      n=normalize(vec3(snowTop(P.xz-vec2(e,0.))-snowTop(P.xz+vec2(e,0.)),2.*e,snowTop(P.xz-vec2(0.,e))-snowTop(P.xz+vec2(0.,e))));
      geometric=n;
      float hollow=texture2D(trod,(P.xz-area.xy)*area.zw).r*(1.-UV.x);
      ao=texture2D(shadow,P.xz/160.+.5).r;
      ao=mix(ao,sqrt(ao),.84)*(1.-.42*hollow);
    #elif defined(GRASS)
      base.rgb=mix(vec3(.076,.085,.055),tint,.13+.87*shade);
      ao=.3+.7*shade;
      shine=.13;
    #elif defined(FIR)
      base.rgb*=tint;
      ao=.72;
    #elif defined(METAL) || defined(GLOW)
      base.rgb=tint*(.73+noiseAt(UV*7.)*.48);
      shine=.76;
    #elif defined(PAINT)
      base.rgb=tint*(.82+noiseAt(P.xy*.9+P.z*.37)*.36);
      shine=.07;
    #elif defined(DRIFT)
      base.rgb=vec3(.83,.897,.96);
      shine=.1;
    #else
      n=detailNormal(n,b,UV);
      base.rgb*=tint;
      #ifdef BARK
        float moss=noiseAt(P.xz*.38+P.y*.19);
        base.rgb*=mix(vec3(.50,.64,.47),vec3(1),smoothstep(.49,.76,moss+P.y*.12));
      #endif
      #ifdef ROCK
        shine=.34;
        ao=.65+.35*n.y;
      #endif
    #endif
    // Let powder collect on exposed ledges and leave a slushy, uneven
    // channel down the middle of the trail. Shadows still show through.
    float cover=0.;
    #ifndef GLOW
      vec2 field=P.xz+P.y*vec2(.27,.79);
      float drift=noiseAt(field*.123);
      float crust=noiseAt(field*.81);
      float frost=drift*.61+crust*.39-.5;
      #ifdef GROUND
        // Everything lies under fresh snow; she wades through the real thing.
        cover=.96;
        vec2 ice=P.xz*.405;
        vec3 ripple=texture2D(powderN,ice).rgb*2.-1.;
        vec3 softNormal=detailNormal(geometric,ripple,ice);
        n=normalize(mix(n,softNormal,cover));
        vec3 snow=texture2D(powder,ice).rgb*vec3(1.11,1.17,1.23);
        base.rgb=mix(base.rgb,snow*(.98+.55*frost),cover);
        ao=mix(ao,sqrt(ao),cover*.84);
        wet*=1.-cover;
      #elif defined(SNOWPACK)
        cover=.96;
        vec2 ice=P.xz*.405;
        vec3 ripple=texture2D(powderN,ice).rgb*2.-1.;
        n=normalize(mix(n,detailNormal(geometric,ripple,ice),.8));
        base.rgb=texture2D(powder,ice).rgb*vec3(1.11,1.17,1.23)*(.98+.55*frost);
        base.rgb*=mix(vec3(1.),vec3(.66,.79,1.),hollow);
      #elif defined(ROCK) || defined(WOOD) || defined(BARK) || defined(METAL) || defined(PAINT)
        float slope=geometric.y*.8+.2*n.y;
        cover=smoothstep(.38,.69,slope+frost*1.45);
        n=normalize(mix(n,geometric,cover*.65));
        #ifdef ROCK
          ao=mix(ao,.95,cover);
        #endif
      #elif defined(FIR) || defined(FERN)
        cover=smoothstep(.36,.82,abs(geometric.y)*.53+.27+frost*1.65)*.89;
        n=normalize(mix(n,vec3(0.,1.,0.),cover*.84));
      #elif defined(GRASS)
        cover=smoothstep(.59,.98,shade+frost*1.85)*.86;
      #endif
      #if !defined(GROUND) && !defined(SNOWPACK)
        base.rgb=mix(base.rgb,vec3(.83,.897,.96)*(.95+.44*frost),cover);
      #endif
      shine=mix(shine,.11,cover);
    #endif
    vec3 L=normalize(vec3(-.41,.62,-.72));
    float diffuse=max(0.,dot(n,L));
    float skyLight=.23+.24*(.5+.5*n.y);
    float luma=dot(base.rgb,vec3(.3,.53,.17));
    vec3 pigment=mix(vec3(luma),base.rgb,.68);
    color=pigment*(vec3(.66,.83,.97)*skyLight + vec3(.43,.465,.48)*diffuse);
    vec3 R=reflect(ray,n);
    float spec=pow(max(0.,dot(R,L)),9.);
    float fresnel=pow(max(0.,1.-abs(dot(n,ray))),3.);
    color+=vec3(.61,.76,.82)*shine*(spec*.53+fresnel*.34)*(.48+diffuse);
    #ifdef GROUND
      float streak=noiseAt(vec2(R.x*1.8+P.x*.13,R.y*.28+P.z*.023));
      color=mix(color,sky(R)*(.15+.84*smoothstep(.28,.7,streak)),wet*(.37+.63*fresnel));
    #endif
    #ifdef METAL
      color+=vec3(.43,.5,.51)*smoothstep(.67,.93,R.y)*.65;
    #endif
    color+=cover*vec3(.039,.056,.077);
    #if defined(GROUND) || defined(SNOWPACK)
      // A snowfield holds what light there is, most of all with more falling.
      ao=mix(ao,1.,.3+.2*storm);
      color*=1.16+.5*storm;
    #endif
    color*=ao;
    color*=mix(vec3(1.),vec3(.27,.36,.62),dusk);
    for(int i=0;i<${LAMPS};i++){
      vec3 toLamp=lamps[i]-P;
      float r=length(toLamp);
      if(r<5.){
        float facing=max(0.,dot(n,toLamp/r));
        float energy=(1.-smoothstep(2.,5.,r))/(.26+r*r)*(1.-.47*cover)*(.94+.03*sin(time*5.)+.02*sin(time*9.));
        float glint=pow(max(0.,dot(R,toLamp/r)),18.);
        color+=power[i]*sqrt(ao)*amber*(pigment*(.13+facing)*1.65+shine*glint*.86)*energy;
      }
    }
    #ifdef GLOW
      float lit=0.;
      for(int i=0;i<${LAMPS};i++)if(distance(P,lamps[i])<.5)lit=max(lit,power[i]);
      color=mix(color*.5,vec3(1.45,1.02,.49)*(.96+.06*sin(time*7.))+vec3(.3,.21,.23)*pow(max(0.,dot(n,-ray)),6.),lit);
    #endif

    #ifdef GROUND
      vec2 offset=P.xz-walker.xz;
      color*=1.-.58*exp(-dot(offset,offset)*6.);
    #endif
    #ifdef SNOWPACK
      // Her shadow, and single crystals that catch the light as you pass.
      vec2 offset=P.xz-walker.xz;
      color*=1.-.4*exp(-dot(offset,offset)*7.);
      if(dist<7.){
        vec2 cell=floor(P.xz*210.);
        vec2 dice=fract(sin(vec2(dot(cell,vec2(12.99,78.23)),dot(cell,vec2(39.35,11.14))))*43758.5);
        float facet=pow(.5+.5*sin(dice.y*40.+dot(cameraPosition,vec3(9.,7.,8.))+time*.6),24.);
        color+=step(.982,dice.x)*facet*(1.-smoothstep(3.,7.,dist))*(.18+1.6*color);
      }
    #endif
  gl_FragColor=vec4(color,1.);
}
`
export function surface(kind, map, normal, tint=[1,1,1], extra={}){
  return new T.ShaderMaterial({
    defines:{[kind]:1},vertexShader,fragmentShader,side:T.DoubleSide,
    uniforms:{...uniforms,albedo:{value:map},bumps:{value:normal},tint:{value:new T.Vector3(...tint)},...extra}
  })
}

// Composite the atmosphere once per visible pixel, including through gaps in
// the branches. Reconstruct radial distance from the hardware depth buffer.
export function atmosphere(renderer,camera){
  const target=new T.WebGLRenderTarget(1,1,{depthTexture:new T.DepthTexture(1,1),samples:4})
  const screen=new T.Scene(),eye=new T.OrthographicCamera(-1,1,1,-1,0,1)
  const post=new T.ShaderMaterial({
    uniforms:{...uniforms,frame:{value:target.texture},depth:{value:target.depthTexture},
      viewWorld:{value:camera.matrixWorld},projectionInv:{value:camera.projectionMatrixInverse}},
    vertexShader:`
      varying vec2 uvScreen;
      varying vec3 viewRay;
      uniform mat4 projectionInv,viewWorld;
      void main(){
        uvScreen=uv;
        viewRay=mat3(viewWorld)*(projectionInv*vec4(position.xy,1.,1.)).xyz;
        gl_Position=vec4(position.xy,0.,1.);
      }`,
    fragmentShader:`
      varying vec2 uvScreen;
      varying vec3 viewRay;
      uniform mat4 viewWorld,projectionInv;
      uniform sampler2D frame,depth,cloud;
      uniform vec3 lamps[${LAMPS}];
      uniform float power[${LAMPS}];
      uniform float time,focus,dusk,mist,aurora,swell,white,storm;
      #define cameraPosition viewWorld[3].xyz
${skyGLSL}
float visibility(vec3 ray,float d){
  // Integrate drifting, ground-hugging fog banks at three depths.
  float haze=0.;
  for(int i=0;i<3;i++){
    vec3 p=cameraPosition+ray*d*(float(i)+.5)/3.;
    float billow=noiseAt(vec2(p.x*.077+p.z*.024,p.y*.184+p.z*.061+p.x*.016)+vec2(-time*.009,time*.002));
    haze+=smoothstep(.32,.86,billow)*exp(-abs(p.y-.32)*.69);
  }
  float depth=max(0.,d-1.8);
  vec3 q=cameraPosition+ray*min(d*.76,11.);
  float strand=noiseAt(q.xz*.063+vec2(time*.006,q.y*.46));
  haze+=1.6*smoothstep(.43,.74,strand)*exp(-abs(q.y-.45)*1.38);
  float optical=mist*depth*(.023+.00295*depth+.035*haze);
  return exp(-optical)*(1.-smoothstep(19.,${horizon.toFixed(1)},d));
}

// Curtains of northern light over the cabin, at dusk only.
vec3 northernLights(vec3 ray){
  if(aurora*dusk<=0. || ray.z<.02 || ray.y<.02)return vec3(0.);
  vec2 q=ray.xz/(ray.y+.3);
  vec3 sum=vec3(0.);
  for(int i=0;i<2;i++){
    float k=float(i);
    float fold=noiseAt(vec2(q.x*.052+time*.0035+k*.37,.21+k*.3+time*.0012))-.5;
    float g=(1.75-.72*k)+2.3*fold-q.y;
    float silk=.45+1.1*noiseAt(vec2(q.x*.43+fold*.8+time*.006,k*.5+.1));
    float curtain=smoothstep(0.,.1,g)*exp(-g*1.75)*silk*silk;
    sum+=curtain*mix(vec3(.1,.78,.56),vec3(.62,.3,.86),smoothstep(.05,1.15,g))*(1.-.35*k);
  }
  return sum*aurora*dusk*smoothstep(.02,.2,ray.y)*smoothstep(.02,.3,ray.z);
}
float viewZ(vec2 p){
  float d=texture2D(depth,p).r;
  return .035*38./(38.-d*(38.-.035));
}
void main(){
  vec3 ray=normalize(viewRay);
  float zEye=viewZ(uvScreen);
  float dist=length(viewRay)*zEye;
  float trans=visibility(ray,dist);
  vec3 color=texture2D(frame,uvScreen).rgb;
  // Depth-dependent soft backdrop for the close shot. Reject foreground
  // samples so the girl and the bird stay in focus at their silhouettes.
  if(focus>0. && zEye>focus+.22){
    float radius=.011*smoothstep(.22,2.4,zEye-focus);
    vec2 dir=vec2(.92,.4);
    float weight=1.;
    for(int i=0;i<18;i++){
      vec2 offset=dir*sqrt((float(i)+.5)/18.)*radius;
      vec2 uv=uvScreen+offset*vec2(projectionInv[1][1]/projectionInv[0][0],1.);
      float w=smoothstep(focus+.06,focus+.22,viewZ(uv));
      color+=texture2D(frame,uv).rgb*w;
      weight+=w;
      dir=mat2(-.737,.676,-.676,-.737)*dir;
    }
    color/=weight;
  }
  // Short-range contact shading in crevices and under foliage.
  if(dist<16.){
    float shade=0.;
    vec2 stepDir=vec2(.032,.017);
    for(int i=0;i<10;i++){
      vec2 offset=stepDir*(float(i)+1.)*.6/zEye;
      float dz=zEye-viewZ(uvScreen+offset);
      shade+=smoothstep(.013,.079,dz)*(1.-smoothstep(.12,.54,dz));
      stepDir=mat2(-.737,.676,-.676,-.737)*stepDir;
    }
    color*=1.-.063*max(0.,shade-1.45)*(1.-smoothstep(10.,16.,dist));
  }
  color=mix(sky(ray)+northernLights(ray),color,trans);
  // Forward scatter around the flames, clipped by the first visible surface.
  for(int i=0;i<${LAMPS};i++){
    vec3 l=lamps[i]-cameraPosition;
    float z=dot(l,ray);
    if(z>0. && z<dist+1. && z<${horizon.toFixed(1)}){
      float h=length(l-z*ray);
      float veil=(1.-smoothstep(5.,${horizon.toFixed(1)},z))*(1.-smoothstep(.08,1.,z-dist));
      // The windows glow softly; only a lantern has a bright flame at its heart.
      float flame=i<5?1.:0.;
      color+=power[i]*amber*veil*mix(.16,1.,flame)*(.44*exp(-h*4.1)+.105*exp(-h*1.32)+.63*flame*exp(-h*14.));
    }
  }
  // The last steps to the door: warm light floods the picture.
  // Screened, so it blooms without burning out to flat yellow.
  vec3 bloom=vec3(1.,.62,.3)*(.2*dot(color,vec3(.3,.6,.1))+.5*exp(-3.4*length((uvScreen-vec2(.5,.52))*vec2(1.35,1.))));
  color+=swell*bloom*max(vec3(0.),1.-color);
  // A gust that swallows everything: sheets of snow torn across the lens.
  if(white>0.){
    vec2 torn=uvScreen*vec2(.5,1.1)+vec2(time*1.15,time*.34);
    float sheet=.6*noiseAt(torn)+.4*noiseAt(torn*2.3+vec2(time*.8,0.));
    float w=smoothstep(sheet*.62,sheet*.62+.42,white*1.06);
    color=mix(color,vec3(.79,.86,.95)*(.8+.4*sheet),w);
  }
  float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  color = (color-vec3(.23)) * vec3(1.07,1.08,1.08) + vec3(.224,.234,.24);
  gl_FragColor=vec4(color+(grain-.5)*.018,1.);
}`

  })
  screen.add(new T.Mesh(new T.PlaneGeometry(2,2),post))
  const size=new T.Vector2()
  const snowScene=new T.Scene()
  snowScene.add(snowfall(target.depthTexture,uniforms,size))
  const draw=scene=>{
    renderer.getDrawingBufferSize(size)
    target.setSize(size.x,size.y)
    renderer.setRenderTarget(target)
    renderer.render(scene,camera)
    renderer.setRenderTarget(null)
    renderer.render(screen,eye)
    renderer.autoClear=false
    renderer.render(snowScene,camera)
    renderer.autoClear=true
  }
  // Smoke, sparks and bulb halos are drawn with the snow, after the fog.
  return Object.assign(draw,{overlay:snowScene,depth:target.depthTexture,size})
}
