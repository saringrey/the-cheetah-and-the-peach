import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { LAMPS, uniforms } from './light.js'
import { GIRL } from '../content/characters.ts'

const {sin,cos,PI}=Math
const vec=(...p)=>new T.Vector3(...p)
const wool=0, hair=1, leather=2, metal=3, skin=4, fur=5
const {lerp,clamp,smoothstep}=T.MathUtils
const X=vec(1,0,0), Z=vec(0,0,1)
const tint=(c,k)=>new T.Color(c).multiplyScalar(k)
const felt=GIRL.coat, binding=tint(felt,.5), seam=tint(felt,2.6)
const trim=tint(GIRL.boots,.36), boot=GIRL.boots, brass=GIRL.coatButtons, denim=GIRL.pants
const jet=GIRL.hair, silk=tint(jet,4.6), dark=tint(jet,.5), tones=[tint(jet,.8),tint(jet,1.3),jet,tint(jet,1.7)]
const peach=GIRL.skin

// Her proportions. Each joint's geometry is cut to a plain pattern, then fitted.
const THIGH=.385, SHIN=.36, SOLE=.066, HIP=.05
const LEG=THIGH+SHIN, STAND=SOLE+LEG-.004
// Ankle to heel, ankle to the ball of the foot, and shoulder to elbow to palm.
const HEEL=.048, BALL=.1, UPPER=.214, FORE=Math.hypot(.242,.025), PALM_TILT=Math.atan2(.025,.242)
const FIT={
  torso:[.8,1.22,.82], hem:[.8,1.5,.82], hood:[.84,1,.84], head:[.74,.86,.78],
  arm:[.72,1.32,.74], hand:[.78,1.04,.78], leg:[.72,1.57,.74], shin:[.72,1.6,.74],
  shaft:[.78,1.9,.8], foot:[.78,.85,.86]
}

// One material for the whole figure. Each joint batches its fixed parts,
// including stitchwork, individual locks of hair, and hardware.
// A little light from the camera, for faces turned away from every lantern.
const fill={value:0}
function fabric(){
  return new T.ShaderMaterial({
    uniforms:{...uniforms,fill},side:T.DoubleSide,
    vertexShader:`
      attribute vec4 pigment;
      varying vec4 dye;
      varying vec3 P,N,local;
      varying vec2 st;
      void main(){
        local=position;
        P=(modelMatrix*vec4(position,1.)).xyz;
        N=mat3(modelMatrix)*normal;
        st=uv;
        dye=pigment;
        gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
      }`,
    fragmentShader:`
      varying vec4 dye;
      varying vec3 P,N,local;
      varying vec2 st;
      uniform sampler2D cloud;
      uniform vec3 lamps[${LAMPS}],walker;
      uniform float power[${LAMPS}];
      uniform float time,dusk,fill;
      void main(){
        vec3 v=normalize(cameraPosition-P);
        vec3 n=normalize(N);
        if(dot(n,v)<0.)n=-n;
        vec3 sun=normalize(vec3(-.41,.62,-.72));
        float up=n.y*.5+.5;
        float rim=pow(max(0.,1.-dot(v,n)),3.);
        float shine=.07;
        float grain=texture2D(cloud,vec2(local.x+local.z*.63,local.y)*2.8).r-.5;
        vec3 base=dye.rgb;
        float fuzz=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
        base*=.955+.09*fuzz;
        float kind=dye.a;
        if(kind<.5){
          float weave=sin(local.y*1100.)*sin((local.x+local.z)*900.);
          base*=1.+grain*.56+.032*weave;
        }else if(kind<1.5){
          float fiber=sin(850.*st.y+12.*sin(st.x*5.));
          base*=.93+.14*fiber+grain*.51;
          shine=.16;
        }else if(kind<2.5){
          shine=.21;base*=1.+grain*.52;
        }else if(kind<3.5){
          shine=.66;
        }else if(kind>4.5){
          base*=.97+.35*grain+.28*(fuzz-.5);
          shine=.031;
        }else{
          float blush=length((vec2(abs(local.x),local.y)-vec2(.04,.06))*vec2(48.,62.));
          base=mix(base,vec3(.9,.42,.36),.3*exp(-blush*blush)*step(.045,-local.z));
        }
        float diffuse=max(0.,dot(n,sun));
        vec3 sky=vec3(.6,.70,.81)*(.48+.4*up)+vec3(.46,.43,.38)*diffuse;
        vec3 back=vec3(.09,.047,.034);
        vec3 color=base*(sky+back);
        vec3 refl=reflect(-v,n);
        color+=shine*vec3(.74,.82,.9)*pow(max(0.,dot(refl,sun)),13.);
        color+=vec3(.63,.78,.84)*rim*(.11+.25*up)*(.3+.7*diffuse);
        vec3 evening=mix(vec3(1.),vec3(.3,.38,.62),dusk);
        color*=evening;
        for(int i=0;i<${LAMPS};i++){
          vec3 l=lamps[i]-P;
          float r=length(l);
          if(r<5.){
            l/=r;
            float k=(1.-smoothstep(2.,5.,r))/(.3+r*r);
            float lambert=max(0.,dot(l,n));
            float gloss=pow(max(dot(refl,l),0.),19.);
            color+=power[i]*vec3(1.,.55,.23)*k*(base*(.1+1.4*lambert)+shine*gloss+rim*.12);
          }
        }
        color+=fill*base*vec3(1.,.8,.64)*(.35+.65*max(0.,dot(n,v)));
        // Cool backlight catches the loose hair and brushed wool.
        float edge=pow(max(0.,1.-dot(v,n)),2.);
        color+=evening*vec3(.49,.63,.73)*edge*(kind<1.5?.27:.09)*up;
        if(kind>4.5)color+=vec3(.18,.16,.13)*rim;
        if(kind<1.5)color+=vec3(.026,.034,.048)*up*up;
        float h=P.y-walker.y;
        gl_FragColor=vec4(color*(.49+.51*smoothstep(.0,.29,h)),1.);
      }`
  })
}

function joint(parent,name,x=0,y=0,z=0,fit){
  const group=new T.Group()
  group.name=name
  group.position.set(x,y,z)
  group.userData.parts=[]
  group.userData.fit=fit
  if(parent)parent.add(group)
  return group
}
function part(group,g,color,kind,x=0,y=0,z=0,rx=0,ry=0,rz=0){
  g.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x,y,z)
  const a=new Float32Array(g.attributes.position.count*4)
  const c=new T.Color(color).convertLinearToSRGB()
  for(let i=0;i<a.length;i+=4){
    a[i]=c.r;a[i+1]=c.g;a[i+2]=c.b;a[i+3]=kind
  }
  g.setAttribute('pigment',new T.BufferAttribute(a,4))
  group.userData.parts.push(g.index?g.toNonIndexed():g)
}
function oval(group,color,kind,x,y,z,w,h,d,rx=0,ry=0,rz=0){
  const steps=w>.05?28:14
  part(group,new T.SphereGeometry(1,steps,steps*.72|0).scale(w,h,d),color,kind,x,y,z,rx,ry,rz)
}
function box(group,color,kind,x,y,z,w,h,d,r,rx=0,ry=0,rz=0){
  part(group,new RoundedBoxGeometry(w,h,d,2,r),color,kind,x,y,z,rx,ry,rz)
}
function cord(group,color,kind,points,r,segments=12,taper=0){
  const path=new T.CatmullRomCurve3(points.map(p=>vec(...p)))
  const g=new T.TubeGeometry(path,segments,r,6,false)
  if(taper){
    const p=g.attributes.position
    for(let i=0;i<=segments;i++){
      const centre=path.getPointAt(i/segments)
      for(let j=0;j<=6;j++){
        const k=i*7+j, v=vec().fromBufferAttribute(p,k).lerp(centre,taper*(i/segments)**2)
        p.setXYZ(k,v.x,v.y,v.z)
      }
    }
    g.computeVertexNormals()
  }
  part(group,g,color,kind)
}
// Tailored elliptical cross sections with optional folds and a curved hem.
function loft(group,color,kind,rows,fold=0,wave=0){
  const sides=fold?64:32, pos=[],uv=[],idx=[]
  for(let j=0;j<rows.length;j++){
    const [y,w,d,z=0,f=1]=rows[j]
    for(let i=0;i<sides;i++){
      const a=i*2*PI/sides
      const k=1+fold*f*(sin(9*a+y*2)+.47*sin(15*a+y*6)+.46*cos(5*a-y*6))
      pos.push(w*k*sin(a), y+wave*f*sin(7*a+.55), z+d*k*cos(a))
      uv.push(i/sides,j/(rows.length-1))
      const u=sides*j+i,b=sides*j+(i+1)%sides
      if(j)idx.push(u-sides,b-sides,b,b,u,u-sides)
    }
  }
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  g.setIndex(idx);g.computeVertexNormals()
  part(group,g,color,kind)
}

// A long oval face: high cheekbones, a narrow jaw, almond eyes and full lips.
function face(head){
  loft(head,peach,skin,[
    [0,.008,.018,-.06],[.008,.026,.044,-.048],[.024,.045,.07,-.034],[.045,.064,.088,-.02],
    [.07,.081,.1,-.011],[.095,.091,.105,-.006],[.12,.094,.108,-.003],[.151,.094,.108],
    [.192,.077,.083],[.215,.01,.014]
  ])
  const rose=0xbf5f58, plum=0x8c3d3c
  cord(head,peach,skin,[[0,.102,-.1075],[0,.085,-.1135],[0,.069,-.1185]],.0054,12)
  oval(head,peach,skin,0,.0665,-.1185,.0085,.0066,.0078)
  for(const s of [-1,1]){
    oval(head,peach,skin,s*.0085,.0645,-.1125,.0056,.0046,.0056)
    oval(head,rose,skin,s*.0078,.0447,-.1068,.0125,.0038,.0048,0,-s*.2,-s*.2)
    oval(head,rose,skin,s*.005,.0375,-.1058,.0125,.0052,.0056,0,-s*.12,s*.1)
  }
  cord(head,plum,skin,[[-.0215,.0432,-.1035],[-.009,.0412,-.1108],[0,.0418,-.1118],[.009,.0412,-.1108],[.0215,.0432,-.1035]],.0012,18)
  const eyes=[]
  for(const s of [-1,1]){
    oval(head,peach,skin,s*.093,.076,.005,.012,.022,.014)
    const eye=joint(head,'Eye '+s,s*.0415*FIT.head[0],.092*FIT.head[1],-.0985*FIT.head[2],FIT.head)
    eye.rotation.y=-s*.36
    eye.rotation.z=s*.07
    oval(eye,0xfff3e6,skin,0,0,0,.021,.0096,.005)
    oval(eye,0x4a2a1a,leather,0,.0004,-.0042,.0098,.0094,.0022)
    oval(eye,0x0f0b0a,leather,0,.0004,-.0058,.0052,.0052,.001)
    oval(eye,0xffffff,metal,-.0028,.0034,-.0068,.0022,.0019,.0008)
    cord(eye,0x09090b,hair,[[-s*.0215,-.0016,-.0012],[-s*.01,.0078,-.0042],[s*.004,.0102,-.0046],[s*.0165,.0062,-.0026],[s*.0285,.0085,.0016]],.0021,20,.55)
    for(let i=0;i<5;i++){
      const x=.004+i*.0048, y=.0098-.0009*i*i*.45
      cord(eye,0x09090b,hair,[[s*x,y,-.004+i*.0006],[s*(x+.0022+i*.0006),y+.003,-.0068+i*.0008],[s*(x+.005+i*.0012),y+.0054,-.0072+i*.0012]],.0008,6,.95)
    }
    cord(eye,0x6d4435,skin,[[-s*.017,-.0052,-.002],[0,-.0097,-.0032],[s*.0185,-.0035,-.001]],.0007,12,.6)
    cord(eye,0xb98163,skin,[[-s*.017,.0088,.0002],[0,.0158,-.0022],[s*.02,.0118,.001]],.0009,14,.8)
    eyes.push(eye)
    cord(head,jet,hair,[[s*.0205,.1165,-.1085],[s*.036,.1195,-.1045],[s*.053,.1198,-.0955],[s*.071,.1135,-.081]],.0024,18,.85)
  }
  return eyes
}

// Centre-parted black hair, worn loose to the shoulders. The crown is fixed to
// the head; the lengths hang from two joints so they swing as she runs.
function hairstyle(head){
  const curtains=[]
  oval(head,dark,hair,0,.122,.022,.107,.121,.107)
  oval(head,jet,hair,0,.174,.003,.103,.066,.112)
  const shell=(s,a,e,k=1)=>[s*.114*k*sin(a)*cos(e),.118+.127*k*sin(e),.008-.121*k*cos(a)*cos(e)]
  for(const s of [-1,1]){
    for(let i=0;i<34;i++){
      const f=i/33, a=1.0+f*2.14, z=-.088+.178*f
      const start=[s*.003,.118+.129*Math.sqrt(1-((z-.006)/.128)**2),z]
      const over=shell(s,a,.95), mid=start.map((n,j)=>(n+over[j])/2+(j===1?.007:0))
      const path=[start,mid,over,shell(s,a,.5),shell(s,a,.05),shell(s,a,-.42)]
      cord(head,tones[i%4],hair,path,.0125,18,.8)
      cord(head,i%3?silk:dark,hair,path.map(([x,y,z])=>[x*1.07+s*.004,y+.007,(z-.008)*1.07+.008]),.0011,16,.6)
    }
    // Soft curtain bangs: from the parting, across the brow, back past the temple.
    for(let i=0;i<15;i++){
      const f=i/14, w=sin(i*2.4)
      const path=[
        [s*.003,.243-.034*f,-.045-.048*f],[s*(.026+.004*w),.231-.045*f,-.078-.033*f],
        [s*(.06+.004*w),.203-.055*f,-.092-.016*f],[s*.092,.16-.046*f,-.078-.004*f],
        [s*.11,.112-.034*f,-.054],[s*.114,.066-.03*f,-.04]
      ]
      cord(head,tones[i%4],hair,path,.0115,20,.82)
      cord(head,i%3?silk:dark,hair,path.map(([x,y,z])=>[x+s*.003,y+.006,z-.0085]),.001,18,.7)
    }
    for(let i=0;i<5;i++){
      cord(head,tones[i%2],hair,[[s*.008,.205-.004*i,-.1],[s*(.026+.004*i),.168-.003*i,-.117],[s*(.055+.005*i),.139-.004*i,-.11],[s*(.083+.003*i),.12-.005*i,-.088]],.006,16,.97)
    }
    const pivot=[s*.02,.1,.02]
    const curtain=joint(head,'Hair '+s,...pivot.map((n,j)=>n*FIT.head[j]),FIT.head)
    curtains.push(curtain)
    const hang=p=>p.map((n,j)=>n-pivot[j])
    for(let i=0;i<30;i++){
      const f=i/29, w=sin(i*2.4), a=1.02+f*2.14+.04*w, end=-.15+.012*sin(i*1.7)-.012*f
      // Down past the jaw, out over the fur collar, and tucked in at the tips.
      const ring=(x,z,y)=>{const b=a+.045*sin(y*26+i*1.9);return hang([s*x*sin(b)+.004*w,y,.016-z*cos(b)+.004*cos(i*2.4)])}
      const path=[ring(.106,.114,.125),ring(.111,.12,.06),ring(.114,.125,.005),ring(.122,.138,-.05),ring(.145,.176,-.1),ring(.152,.19,end)]
      cord(curtain,tones[i%4],hair,path,.0155,22,.62)
      cord(curtain,i%2?silk:dark,hair,path.map(([x,y,z])=>[x+s*.012*sin(a),y+.002,z-.012*cos(a)]),.0012,18,.7)
    }
    // Darkness between the locks, so no daylight shows at the nape.
    for(const y of [.06,.01,-.04,-.09])
      oval(curtain,dark,hair,...hang([s*.04,y,.085+.02*Math.max(0,-y*8)]),.062,.045,.022,0,s*.5)
  }
  return curtains
}

function furTrim(torso){
  // Shape the pile around the entire opening. The tapered guard hairs
  // lean down and out from the collar and catch the cold light at the tips.
  const rim=new T.CatmullRomCurve3([
    [-.03,.33,-.02],[-.062,.352,-.07],[-.113,.35,-.029],[-.137,.346,.041],
    [-.118,.323,.102],[-.075,.297,.146],[0,.282,.156],
    [.075,.297,.146],[.118,.323,.102],[.137,.346,.041],
    [.113,.35,-.029],[.062,.352,-.07],[.03,.33,-.02]
  ].map(a=>vec(...a)))
  part(torso,new T.TubeGeometry(rim,60,.024,16),tint(GIRL.coatTrim,.6),fur)
  let seed=715
  const random=()=>((seed=1664525*seed+1013904223>>>0)/4294967296)
  const pos=[],uv=[],colors=[],normals=[]
  const pile=[.6,.86,1,.92,1.08,.8,.66].map(k=>tint(GIRL.coatTrim,k).convertLinearToSRGB())
  const samples=Array.from({length:220},(_,i)=>{
    const t=(i+.5)/220
    const tangent=rim.getTangentAt(t)
    const side=vec(0,1,0).cross(tangent).normalize()
    return {o:rim.getPointAt(t),tangent,side,up:tangent.clone().cross(side).normalize(),dir:t>.5?-1:1}
  })
  for(let i=0;i<9000;i++){
    const {o,tangent,side,up,dir}=samples[i%220]
    const a=random()*PI*2
    const n=side.clone().multiplyScalar(cos(a)).addScaledVector(up,sin(a))
    const origin=o.clone().addScaledVector(n,.018+random()*.005)
    const tip=origin.clone().addScaledVector(n,.009+.012*random())
      .addScaledVector(tangent,dir*(.004+random()*.014))
    tip.y-=random()*.008
    const w=.0008+.0021*random()
    const dye=pile[Math.floor(random()*pile.length)]
    for(const [k,u] of [[-1,0],[1,0],[0,1]]){
      const point=u?tip:origin.clone().addScaledVector(tangent,w*k)
      pos.push(...point.toArray());uv.push(k,u)
      colors.push(...dye.clone().multiplyScalar(u?1:.64).toArray(),fur)
      normals.push(...n.toArray())
    }
  }
  const g=new T.BufferGeometry()
  for(const [key,array,stride] of [['position',pos,3],['uv',uv,2],['pigment',colors,4],['normal',normals,3]]){
    g.setAttribute(key,new T.Float32BufferAttribute(array,stride))
  }
  torso.userData.parts.push(g)
}

function coat(torso,skirt){
  loft(torso,felt,wool,[
    [-.012,.122,.099],[.07,.106,.085],[.12,.1,.08],[.19,.11,.087],
    [.27,.131,.09],[.321,.143,.083],[.349,.113,.068],[.37,.061,.064]
  ],.014)
  loft(skirt,felt,wool,[
    [-.138,.137,.127],[-.141,.155,.145],[-.132,.16,.15],[-.1,.157,.146],
    [-.035,.148,.132,0,.8],[.022,.131,.108,0,.6],[.098,.106,.087,0,.08]
  ],.034,.003)
  loft(skirt,binding,wool,[[-.133,.162,.152],[-.128,.162,.152]],.034,.003)
  loft(torso,binding,wool,[[.079,.111,.091],[.103,.108,.089]],.01)
  cord(torso,binding,wool,[[-.027,-.006,-.104],[-.023,.127,-.084],[-.027,.224,-.093],[-.026,.33,-.09]],.0026)
  const front=joint(torso,'Buttons')
  const [fx,fy,fz]=FIT.torso
  for(const s of [-1,1]){
    for(const [y,z] of [[.155,-.083],[.215,-.087],[.275,-.087]])oval(front,brass,metal,s*.045*fx,y*fy,z*fz,.0085,.0085,.0045)
    cord(skirt,binding,wool,[[s*.094,.021,-.078],[s*.112,-.012,-.083],[s*.126,-.038,-.084]],.005)
  }
  box(front,brass,metal,0,.091*fy,-.092*fz,.03,.024,.006,.003)
  box(front,binding,wool,0,.091*fy,-.095*fz,.019,.014,.005,.002)

  // The fur-edged hood, down between her shoulders.
  const hood=joint(torso,'Hood',0,.076,0,FIT.hood)
  for(const s of [-1,1])oval(hood,felt,wool,.053*s,.333,-.077,.057,.022,.036,.44,s*.2,-s*.3)
  oval(hood,binding,wool,0,.302,.085,.137,.078,.065)
  for(let i=0;i<3;i++){
    const y=.229+i*.019
    cord(hood,i===1?seam:felt,wool,[[-.125,.347,.023],[-.111,.317,.09],[-.075,y+.023,.132],[0,y,.149],[.075,y+.022,.132],[.11,.314,.093],[.128,.35,.02]],i===1?.006:.019,36)
  }
  furTrim(hood)
  loft(hood,binding,wool,[[.34,.07,.07],[.36,.062,.062],[.372,.056,.058],[.37,.05,.052]])
  const neck=joint(torso,'Neck')
  loft(neck,peach,skin,[[.4,.046,.044],[.435,.036,.036,.002],[.48,.033,.035,.002],[.53,.034,.038,-.002],[.555,.03,.03,-.002]])
}
function arm(torso,s){
  const shoulder=joint(torso,'Shoulder '+s,.108*s,.374,0,FIT.arm)
  loft(shoulder,felt,wool,[[-.175,.046,.051],[-.13,.049,.049],[-.08,.05,.056],[-.02,.056,.056],[.012,.051,.052],[.028,.038,.04],[.038,.01,.01]],.026)
  const elbow=joint(shoulder,'Elbow '+s,0,-.214,0,FIT.arm)
  oval(elbow,felt,wool,0,0,0,.048,.036,.05)
  loft(elbow,felt,wool,[[-.152,.046,.043],[-.114,.045,.043],[-.066,.044,.045],[-.031,.047,.048],[-.015,.048,.049],[.013,.044,.046],[.029,.026,.028]],.03,.002)
  loft(elbow,binding,wool,[[-.152,.049,.047],[-.148,.05,.05],[-.125,.049,.048]],.012)
  // A mitten: the knot of the thumb and the rounded palm give the bird a perch.
  const hand=joint(elbow,'Hand '+s,0,-.042,0,FIT.hand)
  const knit=GIRL.mittens, rib=tint(knit,.78)
  oval(hand,knit,wool,0,-.186,0,.022,.052,.033,-.10)
  oval(hand,tint(knit,.9),wool,-s*.014,-.18,-.027,.0125,.032,.0145,.48)
  loft(hand,rib,wool,[[-.17,.027,.036],[-.154,.028,.036],[-.135,.029,.036]])
  return {shoulder,elbow,hand}
}
function leg(root,s){
  const hip=joint(root,'Hip '+s,HIP*s,0,0,FIT.leg)
  loft(hip,denim,wool,[[-.272,.042,.042],[-.247,.047,.047],[-.15,.051,.052],[.01,.067,.071]])
  const knee=joint(hip,'Knee '+s,0,-THIGH,0,FIT.shin)
  loft(knee,denim,wool,[[-.2,.034,.035],[-.14,.038,.04],[-.11,.044,.047],[-.077,.05,.051],[-.033,.047,.048],[.014,.046,.047]],.03,.002)
  const ankle=joint(knee,'Boot '+s,0,-SHIN,0,FIT.foot)
  const shaft=joint(knee,'Boot top '+s,0,-SHIN,0,FIT.shaft)
  loft(shaft,boot,leather,[[-.035,.047,.055],[-.015,.046,.053],[.026,.041,.047],[.051,.047,.048],[.088,.048,.049]],.029,.002)
  loft(shaft,trim,leather,[[.077,.05,.051],[.086,.051,.052],[.092,.046,.05]])
  oval(ankle,boot,leather,0,-.034,-.043,.051,.038,.098)
  oval(ankle,trim,leather,0,-.064,-.043,.054,.014,.101)
  box(ankle,trim,leather,0,-.064,.015,.081,.022,.064,.01)
  for(let i=0;i<5;i++){
    const y=i*.018-.011,z=-.048-Math.max(0,2-i)*.008
    cord(shaft,tint(boot,2.2),leather,[[-.023,y,z+.006],[0,y+.006,z-.005],[.023,y+.013,z+.005]],.0026,5)
    for(const t of [-1,1])oval(shaft,brass,metal,t*.022,y,z+.006,.0035,.0035,.0035)
  }
  return {hip,knee,ankle}
}

/**
 * Metres covered by one full cycle (two steps) at a speed in m/s. People speed
 * up by stepping both longer and faster; moving her legs at exactly this rate
 * is what keeps her boots from sliding.
 */
export const strideLength=speed=>Math.min(2.1,.5+.46*speed)
/** The share of a cycle each foot spends on the ground. */
const planted=run=>lerp(.62,.38,run)

/**
 * Where an ankle is, at `u` (0..1) through its cycle, from heel strike. On the
 * ground it moves straight back at walking speed, rolling from the heel, over
 * the flat foot, to the toes; then the knee folds and the leg swings through.
 */
function step(u,stride,run,wade,out){
  const S=planted(run), travel=S*stride
  const strike=lerp(.34,.12,Math.max(run,.6*wade)), off=lerp(.72,.95,run)
  const rolled=(q,foot)=>{
    const z=travel*(q-.45)
    const b=strike*(1-smoothstep(q,0,.17)), a=off*smoothstep(q,.5,1.06)**1.25
    foot.z=z+HEEL*(1-cos(b))+SOLE*sin(b)-BALL*(1-cos(a))-SOLE*sin(a)
    foot.y=SOLE*cos(a+b)+HEEL*sin(b)+BALL*sin(a)
    foot.pitch=b-a
    return foot
  }
  if(u<S){out.air=0;return rolled(u/S,out)}
  const v=(u-S)/(1-S), from=rolled(1,{}), to=rolled(0,{})
  const v2=v*v, v3=v2*v, drift=stride*(1-S)
  out.z=(2*v3-3*v2+1)*from.z+(v3-2*v2+v)*drift*.5+(3*v2-2*v3)*to.z+(v3-v2)*drift*.55
  out.y=lerp(from.y,to.y,smoothstep(v,0,1))+(.034+.155*wade+.19*run)*sin(PI*v**.74)
  out.pitch=from.pitch*(1-smoothstep(v,.04,.62))+to.pitch*smoothstep(v,.5,.96)
  out.air=smoothstep(v,0,.16)*(1-smoothstep(v,.86,1))
  return out
}

/** Bend a two-bone limb so its end lands on `d`. `fold` is the way it bends. */
const swing=new T.Quaternion(), spin=new T.Quaternion()
function bend(d,upper,lower,fold,out){
  const l=clamp(d.length(),.1,(upper+lower)*.9995)
  const flex=Math.acos(clamp((l*l-upper**2-lower**2)/(2*upper*lower),-1,1))
  const alpha=Math.atan2(lower*sin(flex),upper+lower*cos(flex))
  out.setFromAxisAngle(X,Math.atan2(-d.z,-d.y))
    .multiply(swing.setFromAxisAngle(Z,Math.asin(clamp(d.x/d.length(),-1,1))))
    .multiply(spin.setFromAxisAngle(X,-fold*alpha))
  return fold*flex
}

export function makeGirl(material=fabric()){
  const root=joint(null,'Girl')
  const hips=joint(root,'Pelvis',0,SOLE+THIGH+SHIN,0),torso=joint(hips,'Torso',0,0,0,FIT.torso)
  const skirt=joint(hips,'Hem',0,0,0,FIT.hem)
  coat(torso,skirt)
  const head=joint(torso,'Head',0,.506,-.004,FIT.head)
  const eyes=face(head),hairs=hairstyle(head)
  const limbs=[-1,1].map(s=>({...arm(torso,s),...leg(hips,s),s}))
  root.traverse(node=>{
    const parts=node.userData.parts
    if(!parts)return
    if(parts.length){
      const geometry=mergeGeometries(parts)
      if(node.userData.fit)geometry.scale(...node.userData.fit)
      const mesh=new T.Mesh(geometry,material)
      mesh.name=node.name+' detail'
      node.add(mesh)
    }
    delete node.userData.parts
    delete node.userData.fit
  })
  const feet=[vec(),vec()]
  const ankles=[{},{}], pitch=[0,0]
  const d=vec(), back=new T.Quaternion(), chain=new T.Quaternion(), flat=new T.Euler(), turnOut=new T.Quaternion()
  function plantLeg(i,x,y,z,tilt){
    const {s,hip,knee,ankle}=limbs[i]
    back.copy(hips.quaternion).invert()
    d.set(x,y,z).sub(hips.position).applyQuaternion(back)
    d.x-=HIP*s
    knee.rotation.set(bend(d,THIGH,SHIN,-1,hip.quaternion),0,0)
    chain.copy(hips.quaternion).multiply(hip.quaternion).multiply(knee.quaternion).invert()
    ankle.quaternion.copy(chain.multiply(turnOut.setFromEuler(flat.set(tilt,-s*.095,0))))
    feet[i].set(x,y,z)
    pitch[i]=tilt
  }
  /**
   * @param phase radians; the left boot lands at 0, the right at PI
   * @param walking 0 standing .. 1 walking, @param run 0 walk .. 1 run
   * @param ground height of the ground under a point beside her
   * @param stride metres per cycle, @param wade 0..1 deep snow
   * @param wind 0..1 leaning into a gust, @param turn -1..1
   */
  function pose(time,phase,walking,run,ground=()=>0,{stride=lerp(1.12,2,run),wade=0,wind=0,turn=0}={}){
    const breath=sin(time*2.1), weight=sin(time*.47)
    // No two steps are quite the same.
    const uneven=1+walking*.05*sin(phase*.31+1.3)
    const mid=PI*planted(run), over=cos(phase-mid), wave=cos(phase)
    const lean=walking*(.035+.15*run+.09*wade)+.2*wind
    hips.rotation.set(-.3*lean-.015*walking,-walking*(.105+.05*run)*wave,-walking*.06*over*(1-.5*run)+.022*weight*(1-walking))
    torso.rotation.set(
      -.028-.7*lean+.009*breath+walking*.02*cos(2*(phase-mid)),
      walking*(.2+.1*run)*cos(phase-.12),
      walking*.052*over-.022*weight*(1-walking)-.07*turn*walking)
    hips.position.x=-walking*.021*over*(1-.6*run)+.016*weight*(1-walking)
    hips.position.z=0
    torso.position.y=.003*breath

    // Her hips ride as high as the legs she is standing on allow: lowest with
    // both boots down, highest as she passes over one.
    let ease=Math.exp(-70*(STAND-walking*(.012+.04*run+.014*wade)))
    for(let i=0;i<2;i++){
      const {s}=limbs[i], a=ankles[i]
      step(((phase/(2*PI)+i/2)%1+1)%1,stride*uneven,run,wade,a)
      const z=lerp(s*.035+.01,a.z,walking)
      const x=HIP*s*lerp(1.25,.72,walking)
      const floor=clamp(ground(x,z),-.14,.14)
      const y=lerp(SOLE,a.y,walking)+floor
      const limit=y+Math.sqrt(Math.max(.02,(.99*LEG)**2-z*z))+.3*a.air*walking*smoothstep(z,-.3,0)
      ease+=Math.exp(-70*limit)
      Object.assign(a,{x,y,z,pitch:a.pitch*walking})
    }
    hips.position.y=-Math.log(ease)/70+walking*run*(.02-.034*cos(2*(phase-mid)))
    for(let i=0;i<2;i++){
      const a=ankles[i]
      plantLeg(i,a.x,a.y,a.z,a.pitch)
    }

    const yaw=torso.rotation.y+hips.rotation.y, roll=torso.rotation.z+hips.rotation.z
    // Heads stay level while everything below them moves.
    head.rotation.set(
      .03-.72*(torso.rotation.x+hips.rotation.x)-.3*lean-.13*wind+.013*sin(time*1.31),
      -.9*yaw-.13*sin(time*.53+.84)*(1-.4*walking)+.25*turn*walking,
      -.75*roll+.03*sin(time*.71+.62))
    const gait=stride/1.15
    skirt.rotation.x=.04+walking*(.03+.03*sin(2*phase-.7)+.05*run)-.12*wind
    skirt.rotation.y=-.5*hips.rotation.y+walking*.05*sin(phase-.5)
    skirt.rotation.z=-walking*.04*sin(phase-.4)+.009*breath+.05*wind*sin(time*7.3)
    skirt.scale.z=1+walking*.2*gait
    for(const eye of eyes)eye.scale.y=(1-.35*wind)*(1-.95*Math.exp(-((time%4.1-3.7)**2)/.0028))
    for(let i=0;i<2;i++){
      const {s,shoulder,elbow}=limbs[i]
      const own=phase+PI*i
      const flutter=wind*(.5*sin(time*9.1+i)+.5*sin(time*13.7+2*i))
      hairs[i].rotation.x=.012*sin(time*1.8+s)-walking*(.03+.07*run+.045*sin(2*phase-.9))-wind*(.3+.12*flutter)
      hairs[i].rotation.z=s*(.01*sin(time*1.39)+walking*(.02+.03*sin(2*phase-.5)))+.05*walking*sin(phase-.6)-.2*wind-.08*flutter
      // Each arm swings with the opposite leg, and its elbow a little later.
      const amount=walking*lerp(.34,.6,run)*Math.min(1.25,gait)
      const fro=-cos(own-.18), late=-cos(own-.62)
      shoulder.rotation.set(
        -.03+.03*walking+amount*fro+.16*wind+.05*wade*walking,
        s*.1*walking,
        s*(.125+.02*breath+.02*walking+.1*wade*walking-.03*wind)-.5*roll)
      elbow.rotation.set(.2+walking*(.14+.95*run+(.15+.1*run)*late)+.6*wind+.22*wade*walking,0,0)
    }
  }
  /** Sit down: `amount` 0..1, on a seat `height` above the floor. */
  function sit(amount,seat){
    if(amount<=0)return
    hips.position.y=lerp(hips.position.y,seat+.085,amount)
    hips.rotation.x=lerp(hips.rotation.x,.1,amount)
    torso.rotation.x=lerp(torso.rotation.x,-.02,amount)
    skirt.rotation.x=lerp(skirt.rotation.x,1.02,amount)
    for(let i=0;i<2;i++){
      const {s}=limbs[i], f=feet[i]
      plantLeg(i,lerp(f.x,s*.075,amount),lerp(f.y,SOLE,amount),lerp(f.z,-.4-.03*s,amount),lerp(pitch[i],0,amount))
    }
  }
  const aim=new T.Quaternion()
  /** Put a mitten on a point in her own space. 0 is her left hand, 1 her right. */
  function reach(i,point,amount){
    if(amount<=0)return
    const {shoulder,elbow}=limbs[i]
    root.updateWorldMatrix(true,true)
    d.copy(point)
    torso.worldToLocal(root.localToWorld(d)).sub(shoulder.position)
    const flex=bend(d,UPPER,FORE,1,aim)
    shoulder.quaternion.slerp(aim,amount)
    elbow.rotation.set(lerp(elbow.rotation.x,flex-PALM_TILT,amount),0,0)
  }
  /** Where a mitten is holding something, in the world. */
  const palm=(i,out)=>limbs[i].hand.localToWorld(out.set(0,-.2,-.025))
  /** World orientation of a mitten. */
  const handQuat=(i,out)=>limbs[i].hand.getWorldQuaternion(out)
  // Blend on top of the idle pose. The returned point follows the mitten
  // exactly through breathing, the landing and the upward push on takeoff.
  function greet(reach,look,tilt){
    const {shoulder,elbow}=limbs[1]
    shoulder.rotation.x=T.MathUtils.lerp(shoulder.rotation.x,.94+.044*tilt,reach)
    shoulder.rotation.z=T.MathUtils.lerp(shoulder.rotation.z,.105,reach)
    elbow.rotation.x=T.MathUtils.lerp(elbow.rotation.x,1.31,reach)
    head.rotation.y=T.MathUtils.lerp(head.rotation.y,-.39,look)
    head.rotation.x=T.MathUtils.lerp(head.rotation.x,-.085+.139*tilt,look)
    head.rotation.z+=.14*look*tilt
    return elbow.localToWorld(vec(0,-.262,-.018))
  }
  // A big mittened wave with the same arm.
  function wave(time,amount){
    const {shoulder,elbow}=limbs[1]
    shoulder.rotation.x=T.MathUtils.lerp(shoulder.rotation.x,.12,amount)
    shoulder.rotation.z=T.MathUtils.lerp(shoulder.rotation.z,2.05,amount)
    elbow.rotation.x=T.MathUtils.lerp(elbow.rotation.x,.1,amount)
    elbow.rotation.z=amount*(.62+.42*sin(time*8.5))
    head.rotation.z+=amount*.07
  }
  pose(0,0,0,0)
  return {root,pose,feet,pitch,greet,wave,sit,reach,palm,handQuat,head,fill}
}
