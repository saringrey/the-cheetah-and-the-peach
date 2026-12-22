import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { uniforms } from './light.js'

const {sin,cos,PI}=Math
const vec=(...p)=>new T.Vector3(...p)
const wool=0, hair=1, leather=2, metal=3, skin=4, fur=5
const felt=0x24262b, binding=0x101114, seam=0x3d4149, lace=0xffdfac
const hide=0x774329, trim=0x3b211d, boot=0x482f27, brass=0xe7aa51
const jet=0x141419, silk=0x36363e, dark=0x09090b, peach=0xf1b38e

// One material for the whole figure. Each joint batches its fixed parts,
// including stitchwork, individual locks of hair, and hardware.
function fabric(){
  return new T.ShaderMaterial({
    uniforms,side:T.DoubleSide,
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
      uniform vec3 lamps[4],walker;
      uniform float time;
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
          float blush=length((vec2(abs(local.x),local.y)-vec2(.059,.069))*vec2(33.,49.));
          base=mix(base,vec3(.93,.38,.29),.45*exp(-blush*blush)*step(.07,-local.z));
        }
        float diffuse=max(0.,dot(n,sun));
        vec3 sky=vec3(.6,.70,.81)*(.48+.4*up)+vec3(.46,.43,.38)*diffuse;
        vec3 back=vec3(.09,.047,.034);
        vec3 color=base*(sky+back);
        vec3 refl=reflect(-v,n);
        color+=shine*vec3(.74,.82,.9)*pow(max(0.,dot(refl,sun)),13.);
        color+=vec3(.63,.78,.84)*rim*(.11+.25*up)*(.3+.7*diffuse);
        for(int i=0;i<4;i++){
          vec3 l=lamps[i]-P;
          float r=length(l);
          if(r<5.){
            l/=r;
            float k=(1.-smoothstep(2.,5.,r))/(.3+r*r);
            float lambert=max(0.,dot(l,n));
            float gloss=pow(max(dot(refl,l),0.),19.);
            color+=vec3(1.,.55,.23)*k*(base*(.1+1.4*lambert)+shine*gloss+rim*.12);
          }
        }
        // Cool backlight catches the loose hair and brushed wool.
        float edge=pow(max(0.,1.-dot(v,n)),2.);
        color+=vec3(.49,.63,.73)*edge*(kind<1.5?.27:.09)*up;
        if(kind>4.5)color+=vec3(.18,.16,.13)*rim;
        if(kind<1.5)color+=vec3(.026,.034,.048)*up*up;
        float h=P.y-walker.y;
        gl_FragColor=vec4(color*(.49+.51*smoothstep(.0,.29,h)),1.);
      }`
  })
}

function joint(parent,name,x=0,y=0,z=0){
  const group=new T.Group()
  group.name=name
  group.position.set(x,y,z)
  group.userData.parts=[]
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

function face(head){
  loft(head,peach,skin,[
    [.001,.01,.025,-.046],[.012,.042,.063,-.036],[.028,.063,.086,-.023],
    [.051,.086,.097,-.013],[.077,.098,.104,-.008],[.095,.099,.105,-.005],
    [.12,.099,.11,-.003],[.151,.098,.11],[.192,.078,.083],[.215,.01,.014]
  ])
  oval(head,peach,skin,0,.069,-.11,.011,.009,.009)
  oval(head,0xde9675,skin,0,.064,-.109,.014,.004,.006)
  cord(head,0x944e46,skin,[[-.021,.049,-.107],[0,.042,-.111],[.021,.049,-.107]],.0019)
  oval(head,0xde8c80,skin,0,.039,-.108,.013,.003,.002)
  const eyes=[]
  for(const s of [-1,1]){
    oval(head,peach,skin,s*.097,.076,.005,.014,.022,.014)
    const eye=joint(head,'Eye '+s,s*.04,.089,-.101)
    eye.rotation.y=-s*.35
    oval(eye,0xffedce,skin,0,0,0,.017,.009,.0045)
    oval(eye,0x593320,leather,0,0,-.004,.0082,.0087,.0023)
    oval(eye,0x1a1512,leather,0,.001,-.006,.005,.006,.001)
    oval(eye,0xffffff,metal,-.002,.003,-.0075,.0019,.0019,.001)
    cord(eye,dark,hair,[[-s*.016,0,-.001],[0,.009,-.004],[s*.015,.004,-.002],[s*.021,.005,0]],.0018,12,.9)
    eyes.push(eye)
    cord(head,jet,hair,[[s*.023,.109,-.109],[s*.045,.113,-.102],[s*.066,.107,-.085]],.0032,14,.75)
  }
  return eyes
}

function hairstyle(head){
  // Parted crown swept towards the two ribbon knots.
  const tails=[]
  oval(head,0x0b0b0c,hair,0,.122,.027,.108,.123,.108)
  oval(head,jet,hair,0,.174,.003,.103,.068,.113)
  for(const s of [-1,1]){
    for(let i=0;i<13;i++){
      const f=i/12
      cord(head,i%3?0x101014:0x16171b,hair,[
        [s*.003,.025+.106*f,.083+.054*sin(f*1.54)],
        [s*.044,.03+.096*f,.078+.053*sin(f*1.61)],
        [s*.079,.043+.055*f,.069+.04*f],[s*.111,.079,.064]
      ],.009,12,.5)
    }
    for(let i=0;i<12;i++){
      const f=i/11
      cord(head,i%2?0x111217:0x191a1e,hair,[
        [s*.077,.136+.064*f,-.074+.054*f],
        [s*(.104+.009*f),.099+.061*f,-.033+.038*f],
        [s*(.109+.004*f),.085+.041*f,.01+.03*f],
        [s*.11,.078,.064]
      ],.009,16,.78)
    }
    for(let i=0;i<28;i++){
      const f=i/27, a=f*PI, front=Math.max(0,-cos(a))
      const path=[
        [s*.004,.125+.125*sin(a),.018+.114*cos(a)-.031*front],
        [s*(.05+.018*sin(a)),.11+.121*sin(a)+.016*front,.017+.116*cos(a)-.017*front],
        [s*(.091+.013*sin(a)),.083+.091*sin(a)+.018*front,.022+.083*cos(a)-.009*front],
        [s*.104,.077+.027*sin(a),.047+.035*cos(a)],
        [s*.118,.077,.065]
      ]
      cord(head,[0x111216,0x18191d,jet,0x202025][i%4],hair,path,.012,13,.51)
      const wisps=path.map(([x,y,z],j)=>[x+s*.007,y+.009*sin(a),z+.008*cos(a)+.002*sin(j*4+i)])
      cord(head,i%3?silk:dark,hair,wisps,.001,16,.73)
    }
    // A few shorter wisps sweep over the forehead and curl by the ears.
    for(let i=0;i<8;i++){
      const f=i/7
      cord(head,i%2?jet:0x1b1b20,hair,[
        [s*.005,.201,-.092],[s*.021,.161,-.116],
        [s*(.02+.062*f),.127+.018*f,-.116+.027*f],
        [s*(.037+.053*f),.116+.023*f,-.11+.038*f]
      ],.009,12,.98)
    }
    for(let j=0;j<4;j++){
      cord(head,j%2?silk:jet,hair,[[s*.004,.207,-.089],[s*.014,.165,-.119],[s*(.033+j*.01),.131,-.113+j*.006],[s*(.038+j*.014),.1+j*.008,-.105+j*.006]],.0025,15,.94)
    }
    cord(head,jet,hair,[[s*.09,.14,-.06],[s*.1,.082,-.035],[s*.092,.046,-.042],[s*.1,.032,-.025]],.006,14,.95)
    const tail=joint(head,'Pigtail '+s,s*.111,.079,.062)
    tails.push(tail)
    for(let i=0;i<13;i++){
      const a=i*2.4
      const path=[
        [0,.009,0],[s*(.035+.021*cos(a)),.006+.023*sin(a),.02+.021*sin(a)],
        [s*(.061+.028*cos(a)), -.06+.009*sin(a),.035+.034*sin(a)],
        [s*(.052+.029*cos(a+.68)), -.128+.02*sin(a),.076+.031*sin(a+.68)],
        [s*(.032+.028*cos(a+1.22)), -.199+.012*sin(a),.101+.028*sin(a+1.22)],
        [s*(.057+.034*cos(a+2)), -.257+.021*sin(a),.119+.034*sin(a+2)]
      ]
      cord(tail,[jet,0x0b0b0e,0x1a1b1f,0x111113][i%4],hair,path,.018,24,.995)
      cord(tail,i%2?silk:dark,hair,path.map(([x,y,z])=>[x+.013*cos(a),y,z+.014*sin(a)]),.0014,24,.99)
    }
    for(let j=0;j<5;j++){
      const f=j/4
      cord(tail,j%2?silk:jet,hair,[[0,.012,0],[s*(.027+.033*f),.021-.009*f,.023],
        [s*(.04+.059*f),-.079,.049+.054*f],[s*(.039+.042*f),-.163,.096+.035*f],
        [s*(.066+.021*f),-.244+.019*sin(j),.115+.037*f]],.0021,22,.94)
    }
    const knot=joint(tail,'Ribbon '+s,s*.017,.013,.05)
    knot.scale.setScalar(1.29)
    knot.rotation.z=s*.24
    for(const t of [-1,1]){
      oval(knot,lace,wool,t*.022,.005,.003,.024,.014,.007,.2,0,t*.34)
      oval(knot,0xf1cd98,wool,t*.013,-.024,.006,.008,.034,.004,0,0,t*.38)
    }
    oval(knot,0xffebcd,wool,0,0,.01,.011,.011,.009)
  }
  return tails
}

function furTrim(torso){
  // Shape the pile around the entire opening. The tapered guard hairs
  // lean down and out from the collar and catch the cold light at the tips.
  const rim=new T.CatmullRomCurve3([
    [-.059,.36,-.071],[-.113,.35,-.029],[-.137,.346,.041],
    [-.118,.323,.102],[-.075,.297,.146],[0,.282,.156],
    [.075,.297,.146],[.118,.323,.102],[.137,.346,.041],
    [.113,.35,-.029],[.059,.36,-.071]
  ].map(a=>vec(...a)))
  part(torso,new T.TubeGeometry(rim,60,.024,16),0xb3997d,fur)
  let seed=715
  const random=()=>((seed=1664525*seed+1013904223>>>0)/4294967296)
  const pos=[],uv=[],colors=[],normals=[]
  const tones=[0xb1957c,0xdac6ac,0xf0e2ce,0xe0c9b3,0xf5e6cf,0xd8c3aa,0xb6aca1]
    .map(c=>new T.Color(c).convertLinearToSRGB())
  const samples=Array.from({length:220},(_,i)=>{
    const t=(i+.5)/220
    const tangent=rim.getTangentAt(t)
    const side=vec(0,1,0).cross(tangent).normalize()
    return {o:rim.getPointAt(t),tangent,side,up:tangent.clone().cross(side).normalize(),dir:t>.5?-1:1}
  })
  for(let i=0;i<5200;i++){
    const {o,tangent,side,up,dir}=samples[i%220]
    const a=random()*PI*2
    const n=side.clone().multiplyScalar(cos(a)).addScaledVector(up,sin(a))
    const origin=o.clone().addScaledVector(n,.018+random()*.005)
    const tip=origin.clone().addScaledVector(n,.009+.012*random())
      .addScaledVector(tangent,dir*(.004+random()*.014))
    tip.y-=random()*.008
    const w=.0008+.0021*random()
    const dye=tones[Math.floor(random()*tones.length)]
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
    [-.012,.127,.099],[.07,.113,.087],[.12,.108,.083],[.19,.115,.087],
    [.27,.133,.09],[.321,.145,.083],[.349,.113,.068],[.37,.061,.064]
  ],.018)
  loft(skirt,felt,wool,[
    [-.158,.16,.144],[-.161,.183,.157],[-.15,.189,.163],[-.127,.184,.156],
    [-.055,.161,.129,0,.73],[.022,.135,.105,0,.52],[.098,.112,.089,0,.08]
  ],.075,.007)
  loft(skirt,binding,wool,[[-.152,.189,.163],[-.145,.188,.163]],.075,.007)
  loft(skirt,0xd0af8e,wool,[[-.185,.17,.145],[-.18,.175,.149],[-.135,.164,.14]],.048,.007)
  loft(torso,binding,wool,[[.075,.12,.095],[.111,.116,.093]],.013)
  for(const y of [.077,.109])loft(torso,felt,wool,[[y,.121,.096],[y+.002,.121,.096]])
  cord(torso,binding,wool,[[-.027,-.006,-.104],[-.023,.127,-.086],[-.027,.224,-.093],[-.026,.33,-.09]],.003)
  for(const s of [-1,1]){
    for(const y of [.096,.166,.238,.301])oval(torso,brass,metal,s*.047,y,y<.13?-.088:-.084,.01,.01,.005)
    oval(torso,felt,wool,.053*s,.333,-.077,.057,.022,.036,.44,s*.2,-s*.3)
    cord(skirt,binding,wool,[[s*.103,.021,-.067],[s*.127,-.012,-.064],[s*.149,-.038,-.06]],.008)
  }
  // The open hood hangs down between the shoulders, above the satchel.
  oval(torso,binding,wool,0,.302,.085,.137,.078,.065)
  for(let i=0;i<3;i++){
    const y=.229+i*.019
    cord(torso,i===1?seam:felt,wool,[[-.125,.347,.023],[-.111,.317,.09],[-.075,y+.023,.132],[0,y,.149],[.075,y+.022,.132],[.11,.314,.093],[.128,.35,.02]],i===1?.009:.019,36)
  }
  furTrim(torso)
  loft(torso,0xcba583,wool,[[.35,.078,.082],[.368,.091,.089],[.383,.083,.083],[.397,.087,.086],[.404,.067,.071]],.027,.003)
  oval(torso,peach,skin,0,.403,0,.05,.038,.052)
}
function satchel(torso){
  for(const s of [-1,1]){
    const path=[[.095,.163,.115],[.106,.255,.087],[.11,.351,.022],[.104,.35,-.056],[.09,.257,-.078],[.105,.142,-.043],[.136,.123,.031],[.09,.116,.12]]
    for(const i of [-1,0,1])cord(torso,i?trim:hide,leather,path.map(([x,y,z])=>[s*(x+i*.008),y,z]),i?.005:.009,32)
    box(torso,brass,metal,s*.095,.229,-.078,.027,.014,.009,.003)
  }
  const bag=joint(torso,'School bag',0,.13,.111)
  box(bag,trim,leather,0,0,0,.216,.207,.096,.032)
  box(bag,hide,leather,0,.002,.013,.217,.199,.086,.03)
  box(bag,0x935533,leather,0,.043,.05,.219,.114,.038,.018)
  cord(bag,trim,leather,[[-.101,.053,.066],[-.096,.008,.066],[-.072,-.006,.068],[0,-.012,.069],[.072,-.006,.068],[.096,.008,.066],[.101,.053,.066]],.003,30)
  box(bag,0x55311d,leather,0,-.031,.069,.033,.111,.009,.004)
  for(const s of [-1,1]){
    box(bag,brass,metal,s*.018,-.038,.076,.004,.032,.005,.002)
    box(bag,brass,metal,0,-.038+s*.015,.076,.04,.004,.005,.002)
    oval(bag,brass,metal,s*.078,.014,.07,.0045,.0045,.002)
  }
  oval(bag,brass,metal,0,-.036,.079,.002,.016,.003)
  box(bag,0xb77a44,leather,0,.056,.07,.067,.029,.004,.002)
  for(let i=0;i<24;i++){
    const x=(i-11.5)*.0074
    box(bag,0xdbab7d,wool,x,.003+x*x*.87,.069,.004,.0015,.0015,.0006,0,0,1.7*x)
  }
  return bag
}
function arm(torso,s){
  const shoulder=joint(torso,'Shoulder '+s,.133*s,.317,0)
  loft(shoulder,felt,wool,[[-.175,.046,.051],[-.13,.049,.049],[-.08,.05,.056],[-.02,.056,.056],[.012,.051,.052],[.028,.038,.04],[.038,.01,.01]],.034)
  const elbow=joint(shoulder,'Elbow '+s,0,-.162,0)
  oval(elbow,felt,wool,0,0,0,.048,.047,.05)
  loft(elbow,felt,wool,[[-.152,.046,.043],[-.114,.045,.043],[-.066,.044,.045],[-.031,.047,.048],[-.015,.048,.049],[.013,.044,.046],[.029,.026,.028]],.045,.002)
  loft(elbow,binding,wool,[[-.152,.049,.047],[-.148,.05,.05],[-.112,.049,.048]],.016)
  loft(elbow,felt,wool,[[-.145,.051,.05],[-.117,.05,.05]],.016)
  oval(elbow,brass,metal,s*.049,-.132,.007,.003,.008,.008)
  // The knot of the thumb and the rounded palm give the bird a perch.
  oval(elbow,lace,wool,0,-.182,0,.024,.049,.034,-.10)
  oval(elbow,0xe5c498,wool,-s*.014,-.18,-.027,.014,.031,.016,.48)
  loft(elbow,0xd9b893,wool,[[-.17,.029,.038],[-.154,.029,.037],[-.14,.03,.037]])
  loft(elbow,binding,wool,[[-.168,.03,.039],[-.164,.03,.039]])
  return {shoulder,elbow}
}
function leg(root,s){
  const hip=joint(root,'Hip '+s,.065*s,0,0)
  loft(hip,0x23232a,wool,[[-.272,.042,.042],[-.247,.047,.047],[-.15,.051,.052],[.01,.067,.071]])
  const knee=joint(hip,'Knee '+s,0,-.245,0)
  loft(knee,0xcaba9e,wool,[[-.227,.032,.033],[-.165,.034,.034],[-.077,.046,.047],[-.033,.043,.043],[.014,.043,.043]])
  loft(knee,lace,wool,[[-.04,.046,.046],[-.035,.047,.048],[-.016,.046,.046],[-.011,.044,.046]])
  const ankle=joint(knee,'Boot '+s,0,-.225,0)
  const shaft=joint(knee,'Boot top '+s,0,-.225,0)
  loft(shaft,boot,leather,[[-.035,.047,.055],[-.015,.046,.053],[.026,.041,.047],[.051,.047,.048],[.088,.048,.049]],.029,.002)
  loft(shaft,trim,leather,[[.077,.05,.051],[.086,.051,.052],[.092,.046,.05]])
  oval(ankle,boot,leather,0,-.034,-.043,.051,.038,.098)
  oval(ankle,0x291d1a,leather,0,-.064,-.043,.054,.014,.101)
  box(ankle,trim,leather,0,-.064,.015,.081,.022,.064,.01)
  for(let i=0;i<5;i++){
    const y=i*.018-.011,z=-.048-Math.max(0,2-i)*.008
    cord(shaft,0xa27c59,leather,[[-.023,y,z+.006],[0,y+.006,z-.005],[.023,y+.013,z+.005]],.0026,5)
    for(const t of [-1,1])oval(shaft,brass,metal,t*.022,y,z+.006,.0035,.0035,.0035)
  }
  return {hip,knee,ankle}
}

export function makeGirl(){
  const root=joint(null,'Girl')
  const hips=joint(root,'Pelvis',0,.545,0),torso=joint(hips,'Torso')
  const skirt=joint(hips,'Hem')
  coat(torso,skirt)
  const bag=satchel(torso)
  const head=joint(torso,'Head',0,.393,-.007)
  const eyes=face(head),tails=hairstyle(head)
  const limbs=[-1,1].map(s=>({...arm(torso,s),...leg(hips,s),s}))
  const material=fabric()
  root.traverse(node=>{
    const parts=node.userData.parts
    if(!parts)return
    if(parts.length){
      const mesh=new T.Mesh(mergeGeometries(parts),material)
      mesh.name=node.name+' detail'
      node.add(mesh)
    }
    delete node.userData.parts
  })
  const feet=[vec(),vec()]
  function pose(time,phase,walking,run,ground=()=>0){
    const step=sin(phase*2), wave=cos(phase), breath=sin(time*2.3)
    const bounce=walking*(.021+.017*run)*step
    const dip=walking*(.046+.011*run)
    const restingFloor=Math.min(0,ground(.065,.048),ground(-.065,-.048))
    hips.position.y=.539-dip+bounce+restingFloor*(1-walking)
    hips.position.x=.013*wave*walking+.008*(1-walking)
    hips.rotation.y=-.085*walking*wave
    torso.rotation.set(-.032-.15*walking*run+.009*breath,.16*walking*wave,.023*sin(phase)*walking)
    torso.position.y=.003*breath
    bag.rotation.z=.044*wave*walking
    bag.position.y=.129-bounce*.23
    head.rotation.set(.052+.017*sin(time*1.31)+.08*walking*run,-.08*walking*wave-.16*sin(time*.74+.84),.043*sin(time*1.17+.62))
    skirt.rotation.x=.049+.064*walking+.055*run*walking
    skirt.rotation.y=-.092*wave*walking
    skirt.rotation.z=-.045*walking*sin(phase)+.009*breath
    for(const eye of eyes)eye.scale.y=1-.95*Math.exp(-((time%4.1-3.7)**2)/.0028)
    for(let i=0;i<2;i++){
      const {s,hip,knee,ankle,shoulder,elbow}=limbs[i]
      const stride=phase+PI*i
      tails[i].rotation.x=.077*sin(time*1.8+s)-.2*walking*(1+run)-.19*walking*sin(2*phase-.62)
      tails[i].rotation.z=s*(.045+.073*sin(time*1.39)+walking*(.12+.13*sin(2*phase)))+.095*wave*walking
      shoulder.rotation.z=s*(.231+.038*breath+.041*walking)
      shoulder.rotation.x=-.175+walking*((.46+.32*run)*cos(stride)-.14*run)
      elbow.rotation.x=.29+.37*walking*run+.13*walking*cos(stride)
      // Solve a two-link chain to lift the swinging foot and plant the other.
      const lift=Math.max(0,-sin(stride))
      const z=-(.204+.063*run)*walking*cos(stride)+s*.048*(1-walking)
      const floor=T.MathUtils.clamp(ground(s*.065,z),-.115,.115)
      const y=hips.position.y-.076-floor-walking*((.092+.058*run)*lift+run*.041)
      const len=T.MathUtils.clamp(Math.hypot(y,z),.07,.47)
      const flex=Math.acos(T.MathUtils.clamp((len*len-.245**2-.225**2)/(2*.245*.225),-1,1))
      hip.rotation.x=Math.atan2(-z,y)+Math.atan2(.225*sin(flex),.245+.225*cos(flex))
      knee.rotation.x=-flex
      ankle.rotation.x=flex-hip.rotation.x-walking*lift*(.26+.35*run)
      ankle.rotation.y=-s*.095
      feet[i].set(.065*s,.076+floor,z)
    }
  }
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
    return elbow.localToWorld(vec(0,-.205,-.021))
  }
  pose(0,0,0,0)
  return {root,pose,feet,greet}
}
