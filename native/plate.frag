#version 300 es
precision highp float;
precision highp int;
uniform vec4 u[32];
uniform highp vec2 pixelOrigin;
uniform highp uvec3 materialKey;
uniform highp sampler2D plane0;
out vec4 pixel;
vec2 cmul(vec2 a,vec2 b){return vec2(a.x*b.x-a.y*b.y,a.x*b.y+a.y*b.x);}
int addressOf(int i){
  int cut=int(u[23].z);
  if(cut>9 && i>=9)return i<cut?7+((i-7)&1):i-cut+9;
  return i;
}
vec2 orbit(int i){i=addressOf(i);return texelFetch(plane0,ivec2(i&255,i>>8),0).rg;}
// Two-float complex arithmetic. The native reference and every polynomial
// coefficient arrive as a high word and its residual. Never reconstruct
// an absolute deep centre in fragment precision.
// Force a binary32 rounding boundary for the error-free transforms.
// u[30].x is zero. Without the bitcast barrier, fast-math drivers may
// reassociate (x+y)-x into y, losing the entire carried residual.
vec2 fp(vec2 x){return uintBitsToFloat(floatBitsToUint(x)^uvec2(uint(u[30].x)));}
vec4 fp4(vec4 x){return uintBitsToFloat(floatBitsToUint(x)^uvec4(uint(u[30].x)));}
vec4 add2(vec4 x,vec4 y){
  vec2 s=fp(x.xy+y.xy),v=fp(s-x.xy);
  vec2 e=fp(x.xy-fp(s-v))+fp(y.xy-v)+x.zw+y.zw;
  vec2 z=fp(s+e);return vec4(z,fp(s-z)+e);
}
vec4 mul2(vec4 x,vec4 y){
  vec4 a=x.xyxy,b=vec4(y.x,-y.y,y.y,y.x),p=fp4(a*b);
  vec4 h=uintBitsToFloat((floatBitsToUint(a)+uvec4(2048u))&uvec4(0xfffff000u));
  vec4 k=uintBitsToFloat((floatBitsToUint(b)+uvec4(2048u))&uvec4(0xfffff000u));
  vec4 l=fp4(a-h),m=fp4(b-k);
  vec4 e=fp4(fp4(fp4(h*k-p)+l*k)+h*m)+l*m+x.zwzw*b+a*vec4(y.z,-y.w,y.w,y.z);
  return add2(vec4(p.xz,e.xz),vec4(p.yw,e.yw));
}
vec4 referenceAt(int j){j=addressOf(j);return texelFetch(plane0,ivec2(j&255,j>>8),0);}
// Address the inverse images of points in the log-potential plane. A cell
// has one persistent, stratified sample. The sample lives in orbit space,
// so a camera move reveals the same light at a new scale.
vec3 star(vec2 chart,vec2 span,float order,float width){
  vec2 cell=floor(chart);
  uvec3 seed=uvec3(ivec3(cell,order));
  if(u[29].x>0.)seed.z+=uint(u[28].x)+(uint(u[28].y)<<16u);
  uvec3 h=seed^materialKey;
  h=((h>>16u)^h)*uvec3(2246822519u,3266489917u,668265263u);
  h=(h^h.yzx^h.zxy)*uvec3(3266489917u,2246822519u,668265263u);
  h=((h>>15u)^h)*uvec3(668265263u,2246822519u,3266489917u);
  vec3 samplePoint=vec3(h>>8u)*(1./16777216.);
  float power=samplePoint.z*samplePoint.z;
  power*=power;power*=power;
  // Project a finite stellar footprint. The old 1-cell evaluator cut
  // through the centre of a glow at the edge of the chart. Leave a
  // complete kernel around each source and taper light outside its halo.
  vec2 pos=fract(chart);
  vec2 inset=clamp(.88*width/span,vec2(.055),vec2(.29));
  vec2 delta=(pos-mix(inset,1.-inset,samplePoint.xy))*span;
  float d2=dot(delta,delta)/(width*width*(.35+1.3*power));
  vec2 edge=min(pos,1.-pos)*span;
  float coverage=smoothstep(0.,.84*width,min(edge.x,edge.y));
  float glow=(exp2(-1.60*d2)+.045*exp2(-.16*d2))*coverage;
  float value=(.08+1.7*power)*glow;
  return mix(vec3(.075,.28,1.04),mix(vec3(.36,.66,1.),vec3(1.35,.89,.56),samplePoint.x),power)*value;
}
// log of the escape radius grows by the degree each step.
float order(float l){
  return u[0].x==6.?log(l)/log(u[3].x):log2(l);
}
vec3 lightCloud(vec2 z,float n,float lm,float d,float w,vec2 normal){
  float a=atan(z.y,z.x)/6.28318530718+.5;
  float r=order(lm);
  float s=max(.01,d/.94);
  vec2 spacing=s*vec2(u[0].x==6.?log(u[3].x):.69314718,6.2831853/lm);
  vec2 c=vec2(r,a);
  float slope=dot(normal,vec2(.588,.809));
  float shine=.5+.5*cos(1.274*(n-r)+.7*normal.y+(u[29].x>0.?u[28].z:0.));
  float heat=.5+.5*cos(2.511*(n-r)+.46*slope+(u[29].x>0.?u[28].w:0.));
  float gas=1./(1.+.065*d+.0035*d*d);
  vec3 cloud=mix(vec3(.003,.015,.074),vec3(.046,.18,.67),shine);
  vec3 haze=mix(vec3(.025,.115,.55),vec3(.34,.61,1.08),heat*heat);
  vec3 core=mix(vec3(.36,.68,1.36),vec3(1.68,1.24,1.02),shine*shine);
  vec3 light=cloud*gas*(.36+.27*slope+.16*heat);
  light+=haze*(.52+.39*slope)/(1.+.087*d*d);
  light+=core*(.45+.33*w)/(1.+4.*d*d);
  // Orbit order advances when |z| reaches 1e6. The same quadratic
  // potential continues across this seam. Fade only the finite sources
  // on its two sides. Keep the analytic surface continuous.
  float ring=fract(order(lm/(u[0].x==6.?9.21034037:13.81551056)));
  float seam=smoothstep(0.,.067,min(ring,1.-ring));
  vec2 chart=vec2(c.x,c.y+.138*r+.097*sin(6.2831853*c.y));
  float k=smoothstep(7.,28.,d);
  if(k>0.)light+=star(chart*vec2(4.,3.),spacing/vec2(4.,3.),n,1.26)*k*.95*seam;
  float f=smoothstep(20.,85.,d);
  if(f>0.)light+=star(vec2(c.x,c.y-.09*r)*vec2(13.,11.),spacing/vec2(13.,11.),n+241.,.90)*f*.48*seam;
  float l=smoothstep(3.,14.,d)*(1.-smoothstep(55.,215.,d));
  if(l>0.)light+=star(c*vec2(2.,1.),spacing/vec2(2.,1.),n+113.,1.04)*l*seam;
  return light;
}
vec3 silver(vec2 z,vec2 deriv,float n,float gain){
  float lm=log(max(1.00001,length(z)));
  float d=.94*lm*length(z)/max(1.e-32,length(deriv)*gain);
  float nu=n+1.-order(lm);
  float w=exp(-max(0.,nu-u[4].x)/u[4].y);
  float edge=1./(1.+pow(d*(u[0].x==3.?3.:2.),2.4));
  float energy=u[3].y;
  float glow=1./(1.+d*.31+.004*d*d);
  vec2 normal=normalize(cmul(z,vec2(deriv.x,-deriv.y)/max(1.,max(abs(deriv.x),abs(deriv.y)))));
  // A derivative gives the outward normal to an equipotential even
  // when the centre itself is below the fragment precision.
  float phase=u[3].z;
  vec2 key=vec2(cos(2.16+phase),sin(2.16+phase));
  float facing=dot(normal,key);
  float ridge=max(0.,facing+.18);
  float contour=.5+.5*cos(6.2831853*nu);
  float ink=(.30+.70*w)*edge;
  vec3 rgb=vec3(.85,.925,1.)*ink;
  float scatter=(.035+.13*ridge)*glow*(.46+.54*w);
  rgb+=vec3(.34,.55,.90)*scatter;
  if(u[0].y==1.){
    rgb=vec3(1.2,.57,.155)*ink+vec3(.032,.19,.66)*(.24+.16*ridge)*glow;
    rgb+=vec3(1.,.38,.06)*scatter*contour;
  }
  if(u[0].y==2.){
    vec3 hot=mix(vec3(1.,.14,.025),vec3(.99,.96,.88),vec3(w,pow(w,.84),w*w));
    rgb=hot*ink+mix(vec3(.075,.095,.36),vec3(.76,.135,.04),w)*glow*(.23+.20*ridge);
  }
  if(u[0].y==3.)rgb=vec3(.7,.86,1.)*(ink*.75+ridge*exp(-.22*d)*.92+glow*.05);
  // A polished, ridged surface over the continuous escape potential.
  // The distance estimate is in device pixels. Fade the orders as they
  // approach the sampling frequency, including during the fast pass.
  float light2=pow(clamp(.5+.5*facing,0.,1.),3.);
  if(u[0].y==1. || u[0].y==0.){
    float t=1.04719755*nu+.37*phase;
    float fringe=.5+.5*cos(t);
    float fine=smoothstep(2.,16.,d);
    float ridgePhase=3.*t+.28*sin(2.*t);
    float flute=cos(ridgePhase)*fine;
    float side=dot(normal,vec2(-key.y,key.x));
    float light=.5+.5*facing;
    float shear=.5+.5*side;
    float rise=(.57+.43*flute)*(.35+.65*light);
    float sky=.5+.5*cos(.52*t+1.2*side);
    vec3 enamel=mix(vec3(.0011,.0048,.016),vec3(.003,.063,.121),sky*sky);
    vec3 steel=mix(vec3(.008,.035,.132),vec3(.088,.562,.565),shear);
    vec3 brass=mix(vec3(.32,.049,.005),vec3(1.71,.642,.12),light);
    vec3 metal=u[0].y==1.?brass:mix(steel,vec3(1.1,1.3,1.5),light);
    float rim=pow(.5+.5*cos(ridgePhase-.6),12.)*fine;
    float spec=pow(max(0.,.84*facing+.54*side),14.);
    float second=pow(max(0.,-.93*facing+.36*side),8.);
    float relief=rise*rise;
    float shallow=1./(1.+.033*d);
    vec3 field=enamel*(.24+.76*rise);
    field+=steel*(.012+.14*relief+.075*second)*(.28+.72*fringe);
    field+=metal*(.065*relief+.63*spec)*rim*(.32+.68*shallow);
    field+=vec3(.28,.52,.72)*second*(.028+.08*rim);
    float wire=exp(-.16*d);
    float hot=(.55+.45*w)*(.73+.27*light);
    vec3 core=metal*(.47*glow+wire*hot)+vec3(1.,.925,.76)*edge*1.1;
    core+=metal*shallow*shallow*(.025+.33*spec)*hot;
    // Resolve the next orders of the continuous potential only while
    // their projected wavelengths span several display pixels.
    float etch=smoothstep(8.,34.,d);
    float facet=cos(2.*ridgePhase+.58*side);
    float cut=pow(max(0.,facet),12.)*etch;
    field+=steel*cut*(.018+.14*spec)*(.32+.68*shear);
    field+=metal*(.045+.055*side)*rim*rim*shallow;
    rgb=field+core;
    if(u[0].y==1.){
      // The same orbit gives both the resolved particle population and
      // the continuous highlight. Express its width in physical pixels.
      float nearField=1./(1.+.00093*d*d);
      float roll=.33+.67*nearField;
      vec3 starlight=lightCloud(z,n,lm,d,w,normal);
      vec3 crystal=field*vec3(.64,.80,1.12)*roll;
      vec3 lamp=mix(vec3(.20,.53,1.24),vec3(1.26,.66,.24),
                     smoothstep(.21,.97,light)*(.43+.57*fringe));
      float thread=1./(1.+3.24*d*d);
      crystal+=lamp*(.54*glow+.56*wire)*hot+vec3(1.19,1.21,1.32)*thread;
      crystal+=lamp*shallow*shallow*(.03+.48*spec)*hot;
      rgb=crystal+starlight*vec3(1.03,.92,.76);
      if(u[0].x!=0.){
        // Narrow clusters carry the angular information of an entire
        // neighbourhood. Retain the escape phase between the fine lines.
        float ridgeLight=.5+.5*cos(1.345*nu+.63*side);
        float prism=.5+.5*cos(.46*nu+1.3*facing);
        float depth=1./(1.+d*2.);
        vec3 tint=mix(vec3(.17,.41,1.),vec3(1.,.48,.21),prism*prism);
        vec3 veil=vec3(.06,.13,.32)+tint*(.15+.73*pow(ridgeLight,3.));
        rgb*=mix(vec3(.78),veil,depth);
      }
    }
  }else rgb*=.63+.84*light2+.25*pow(max(0.,1.-abs(facing-.61)*1.35),6.);
  vec3 radiance=max(vec3(0.),rgb)*energy*1.64;
  vec3 c=radiance*(1.+.55*radiance)/(1.+radiance*(1.+.55*radiance));
  vec3 code=mix(12.92*c,1.055*pow(c,vec3(1./2.4))-.055,step(vec3(.0031308),c));
  float q=fract(52.982*fract(dot(fp(gl_FragCoord.xy+pixelOrigin),vec2(.06711056,.00583715))));
  return code+(q-.5)/255.;
}
// abs(a+d)-abs(a) with no subtraction of two rounded absolute positions.
// The perturbation is a mantissa in the current local power-of-two chart.
float foldChange(float a,float d,float scale){
  if(a==0.)return abs(d);
  float h=a<0.?-d:d;
  if(abs(a)+h*scale>=0.)return h;
  return -h-2.*abs(a)/scale;
}
vec2 reciprocal(vec2 a){
  float m=max(abs(a.x),abs(a.y));
  vec2 v=a/max(1.e-19,m);
  return vec2(v.x,-v.y)/max(1.e-30,m*dot(v,v));
}
// Newton's degree d map is ((d-1)z + z^(1-d))/d. Propagate its
// divided difference in a local exponent until ordinary coordinates
// resolve the two trajectories. Nova translates on every iteration.
vec3 basins(vec2 pos,vec2 point,int limit){
  float degree=u[3].x;
  bool nova=u[29].y>0.;
  int last=int(u[4].w)-1;
  float base=u[23].x,expnt=base;
  vec2 delta=nova?vec2(0.):pos*u[3].w;
  vec2 z=nova?vec2(1.,0.):point;
  vec2 c=nova?point:vec2(0.);
  float prev=1.,age=0.;
  vec2 direction=vec2(1.,0.);
  for(int i=0;i<limit;i++){
    if(i<=last){
      vec2 a=orbit(i);
      z=a+delta*exp2(expnt);
      if(i<last && dot(a,a)>1.e-14 && dot(z,z)>1.e-14){
        vec2 r=reciprocal(cmul(a,a)),s=reciprocal(cmul(z,z));
        vec2 u2=cmul(r,s);
        if(degree>4.)u2=cmul(u2,r+s);
        vec2 f=(vec2(degree-1.,0.)-cmul(a+z,u2))/degree;
        delta=cmul(f,delta)+(nova?pos*u[3].w*exp2(base-expnt):vec2(0.));
        float mag=max(abs(delta.x),abs(delta.y));
        if(mag>64. && expnt<0.){
          float inc=min(-expnt,floor(log2(mag)));
          delta*=exp2(-inc);expnt+=inc;
        }
        if(max(abs(delta.x),abs(delta.y))*exp2(expnt)<.01)continue;
        z=orbit(i+1)+delta*exp2(expnt);
        last=-1;continue;
      }
      last=-1;
    }
    if(dot(z,z)<1.e-15)break;
    vec2 r=reciprocal(cmul(z,z));
    if(degree>4.)r=cmul(r,r);
    vec2 correction=(r-z)/degree+c;
    z+=correction;
    float dist=length(correction);
    if(dist<1.e-6){
      float a=log(max(1.,-log(max(prev,1.e-17))));
      float b=log(max(1.,-log(max(dist,1.e-17))));
      age=float(i)+clamp((2.6257919-a)/max(.00001,b-a),0.,1.);
      break;
    }
    direction=correction/dist;prev=dist;
  }
  if(age==0.)return vec3(0.);
  // Measure time relative to a common resolved orbit. The many leading
  // steps shared by a deep view carry no local brightness information.
  float t=max(0.,age-u[4].x+2.);
  float angle=atan(z.y,z.x)+u[3].z;
  float facing=dot(direction,vec2(.52,.854166));
  float power=1.-exp(-.049*t);
  float braid=.5+.5*cos(1.51*age+.81*facing);
  float glint=pow(braid,12.)*smoothstep(.09,.4,power);
  float hot=.5+.5*cos(angle-.6);
  vec3 cold=vec3(.038,.24,.76),warm=vec3(.93,.47,.14);
  if(u[0].y==0.)warm=vec3(.22,.68,.75);
  if(u[0].y==2.){cold=vec3(.19,.035,.2);warm=vec3(.97,.24,.038);}
  vec3 lamp=mix(cold,warm,hot*hot);
  if(u[0].y==3.)lamp=vec3(.54,.69,.86);
  float energy=power*power;
  vec3 flux=lamp*energy*(.22+.5*braid+.35*power+.55*glint);
  flux+=mix(lamp,vec3(.94,.97,1.),.62)*energy*energy*(1.4+3.*glint);
  vec3 light=1.-exp(-u[3].y*flux);
  return mix(light*12.92,1.055*pow(light,vec3(1./2.4))-.055,step(vec3(.0031308),light));
}
void main(){
  int family=int(u[0].x),limit=int(u[2].x);
  vec2 pos=fp(gl_FragCoord.xy+pixelOrigin)-.5*u[0].zw;
  if(family==3)pos.y=-pos.y;
  float stepPx=u[4].z;
  vec2 c=u[1].xy+pos*stepPx;
  vec2 z=vec2(0),dz=vec2(0),dy=vec2(0);
  if(family==7){pixel=vec4(basins(pos,c,limit),1.);return;}
  int i=0;
  float exponent=u[23].x;
  if(family==4){z=c;c=u[2].zw;dz=vec2(stepPx,0);}
  if(family==0 && u[1].z<3.){
    float q=dot(c-vec2(.25,0),c-vec2(.25,0));
    if(q*(q+c.x-.25)<.25*c.y*c.y || dot(c+vec2(1,0),c+vec2(1,0))<.0625){pixel=vec4(0,0,0,1);return;}
  }
  if(u[4].w<0.){pixel=vec4(0,0,0,1);return;}
  if(u[4].w>.5 && (family==3 || family==5 || family==6)){
    // The critical orbit is shared. Each address carries only its local
    // parameter difference and the two columns of the tangent map.
    int j=0,last=int(u[4].w)-1;
    vec2 delta=vec2(0.);
    float base=exponent;
    if(u[5].x>0.){
      j=int(u[5].x);exponent=u[5].y;
      dz=u[6].xy;dy=u[6].zw;
      delta=dz*pos.x+dy*pos.y;
    }
    for(i=j;i<limit;i++){
      float scale=exp2(exponent);
      vec2 ref=orbit(j),offset=delta*scale;
      z=ref+offset;
      float r2=dot(z,z);
      if(r2>4.)break;
      if(j>=last || r2<dot(offset,offset)){
        // Continue at reference zero without dropping the pixel residual.
        if(scale>0.)delta=z/scale;
        j=0;ref=vec2(0.);
      }
      if(family==3){
        vec2 f=sign(z+vec2(1.e-30));
        dz*=f;dy*=f;
        delta=vec2(foldChange(ref.x,delta.x,scale),foldChange(ref.y,delta.y,scale));
        ref=abs(ref);z=abs(z);
      }else if(family==5){
        ref.y=-ref.y;delta.y=-delta.y;z.y=-z.y;dz.y=-dz.y;dy.y=-dy.y;
      }
      // (z^p - ref^p)/(z-ref), including its value at z == ref.
      vec2 f=z+ref,d=2.*z;
      if(family==6){
        vec2 r=cmul(ref,ref),t=cmul(z,z);
        f=cmul(f,z)+r;d=3.*t;
        if(u[3].x>3.5){f=cmul(f,z)+cmul(r,ref);d=4.*cmul(t,z);}
      }
      float stepLocal=u[3].w*exp2(base-exponent);
      delta=cmul(f,delta)+pos*stepLocal;
      dz=cmul(d,dz)+vec2(stepLocal,0.);
      if(family!=6)dy=cmul(d,dy)+vec2(0.,stepLocal);
      if(last>0)j++;else delta+=c/scale;
      if(max(max(abs(dz.x),abs(dz.y)),max(abs(dy.x),abs(dy.y)))>1.e14){
        dz*=1.e-5;dy*=1.e-5;
      }
      if(exponent<0. && max(abs(delta.x),abs(delta.y))>=4096.){
        float r=min(12.,-exponent);
        float k=exp2(-r);delta*=k;dz*=k;dy*=k;exponent+=r;
      }
    }
  }else if(u[4].w>.5){
    bool julia=family==4;
    dz=vec2(0);
    int start=int(u[5].z),last=int(u[4].w)-1;
    vec2 dc=stepPx*pos;
    bool nested=family==0 && u[29].x>0.;
    vec2 q=(nested?pos+u[29].zw:pos)*u[5].x;
    vec2 delta=vec2(0.);
    for(int m=13;m>=6;--m){
      vec4 pair=u[m];
      dz=cmul(dz,q)+delta;
      delta=cmul(delta,q)+pair.zw;
      dz=cmul(dz,q)+delta;
      delta=cmul(delta,q)+pair.xy;
    }
    dz=(cmul(dz,q)+delta)*u[5].x;
    delta=cmul(delta,q);
    int j=start;
    // A long tail or a large derivative amplifies the rounding of a
    // moving pixel. Replay that pixel from the shared polynomial,
    // including the low words, before its colour can be displayed.
    bool refine=julia || u[22].y>.5 || (u[1].z<12. && last-start>128);
    if(!refine){
      vec2 slope=dz;
      z=orbit(j)+delta;
      for(i=start;i<limit;i++){
        if(dot(z,z)>4.)break;
        vec2 ref=orbit(j);
        if(dot(z,z)<dot(delta,delta)||j>=last){delta=z;j=0;ref=vec2(0);}
        dz=2.*cmul(z,dz)+vec2(stepPx,0);
        delta=cmul(2.*ref+delta,delta)+dc;
        j++;
        z=orbit(j)+delta;
      }
      refine=(i-start>48 || dot(dz,dz)>65536.);
      if(refine){j=start;dz=slope;}
    }
    if(refine){
      vec4 pos2=vec4(pos,0,0);
      if(nested)pos2=add2(pos2,vec4(u[29].zw,u[27].zw));
      vec4 dc2=julia?vec4(0):mul2(pos2,vec4(stepPx,0,u[5].w,0));
      vec4 q2=mul2(pos2,vec4(u[5].x,0,u[22].x,0));
      vec4 d2=vec4(0);
      for(int k=13;k>=6;k--){
        d2=add2(mul2(d2,q2),vec4(u[k].zw,u[k+8].zw));
        d2=add2(mul2(d2,q2),vec4(u[k].xy,u[k+8].xy));
      }
      d2=mul2(d2,q2);
      for(i=start;i<limit;i++){
        vec4 ref=vec4(0);
        if(j>=0){
          int period=int(u[23].y);
          if(period==1)ref=u[24];
          else if(period>1)ref=u[24+(j-start)%period];
          else ref=referenceAt(j);
        }
        // Shared binary exponent for a tiny dynamical displacement and
        // its derivative. Carry until the two-float continuation can take it.
        if(exponent<0. && j>=0){
          float gain=exp2(exponent);
          vec2 base=ref.xy+ref.zw;
          z=base+gain*d2.xy;
          float gap=dot(base,base)-4.;
          float deltaR=2.*dot(base,d2.xy)+gain*dot(d2.xy,d2.xy);
          if(gap==0.?deltaR>0.:gap+gain*deltaR>0.)break;
          if(j>=last){
            d2=add2(mul2(add2(ref,gain*d2),add2(ref,gain*d2)),vec4(c,u[22].zw));
            dz=2.*cmul(z,dz)*gain;exponent=0.;j=-1;continue;
          }
          if(all(equal(ref,vec4(0)))){
            dz=2.*cmul(d2.xy,dz);
            d2=mul2(d2,d2);exponent*=2.;
          }else{
            dz=2.*cmul(z,dz);
            d2=mul2(add2(2.*ref,gain*d2),d2);
          }
          float m=max(abs(d2.x),abs(d2.y));
          if(m>16. || (m>0. && m<.0625)){
            float e=min(-exponent,floor(log2(m)));
            float inv=exp2(-e);d2*=inv;dz*=inv;exponent+=e;
          }
          if(exponent>=-16.){
            float unit=exp2(exponent);
            d2*=unit;dz*=unit;exponent=0.;
          }
          j++;continue;
        }
        vec4 z2=add2(ref,d2);z=z2.xy+z2.zw;
        float zsq=dot(z,z);
        if(zsq>4.)break;
        if(julia && zsq==4.){
          vec4 radius=mul2(z2,z2*vec4(1.,-1.,1.,-1.));
          if((radius.x-4.)+radius.z>0.)break;
        }
        dz=2.*cmul(z,dz)+vec2(julia?0.:stepPx,0);
        if(julia){
          // The open unit disk is invariant at c=0.
          if(zsq<.99999 && all(equal(c,vec2(0))) && all(equal(u[22].zw,vec2(0)))){
            pixel=vec4(0,0,0,1);return;
          }
          if(j<0 || j>=last || zsq<dot(d2.xy,d2.xy)){
            d2=add2(mul2(z2,z2),vec4(c,u[22].zw));
            j=-1;continue;
          }
        }else if(!nested && (zsq<dot(d2.xy,d2.xy)||j>=last)){
          // An ordinary reference can restart at zero. A folded return
          // carries only its two cycle values, so keep its phase intact.
          d2=z2;j=0;ref=vec4(0);
        }
        d2=add2(mul2(add2(2.*ref,d2),d2),dc2);
        j++;
      }
    }
  }else if(u[31].z>0.){
    // Keep the same family branches and expression order as the plain
    // loop below. Removing the inactive branches changes rounding on
    // some drivers. Two consecutive tests cover both cycle parities.
    for(i=0;i<limit;i++){
      if(dot(z,z)>4.)break;
      if((i&6)==0){
        vec2 e=z-u[31].xy;
        if(dot(e,e)<u[31].z){pixel=vec4(0,0,0,1);return;}
      }
      if(family==3){
        dy*=sign(z+vec2(1.e-30));
        dz*=sign(z+vec2(1.e-30));
        z=abs(z);
      }else if(family==5){z.y=-z.y;dz.y=-dz.y;dy.y=-dy.y;}
      vec2 d=2.*z, f=cmul(z,z);
      if(family==6){
        d=3.*f;
        f=cmul(f,z);
        if(u[3].x>3.5){d=4.*f;f=cmul(f,z);}
      }
      if(family==3 || family==5)dy=cmul(d,dy)+vec2(0.,stepPx);
      dz=cmul(d,dz)+vec2(family==4?0.:stepPx,0);
      z=f+c;
    }
  }else{
    for(i=0;i<limit;i++){
      if(dot(z,z)>4.)break;
      if(family==3){
        dy*=sign(z+vec2(1.e-30));
        dz*=sign(z+vec2(1.e-30));
        z=abs(z);
      }else if(family==5){z.y=-z.y;dz.y=-dz.y;dy.y=-dy.y;}
      vec2 d=2.*z, f=cmul(z,z);
      if(family==6){
        d=3.*f;
        f=cmul(f,z);
        if(u[3].x>3.5){d=4.*f;f=cmul(f,z);}
      }
      if(family==3 || family==5)dy=cmul(d,dy)+vec2(0.,stepPx);
      dz=cmul(d,dz)+vec2(family==4?0.:stepPx,0);
      z=f+c;
    }
  }
  if(i==limit){pixel=vec4(0,0,0,1);return;}
  // Count the first crossing of radius two. Continue the escaping
  // orbit only to obtain its distance, normal and smoothed colour.
  int shadeIt=i;
  if(family==0){
    for(int k=0;k<8;k++){
      if(dot(z,z)>=1.e12) break;
      dz=2.*cmul(z,dz)+vec2(stepPx,0);
      z=cmul(z,z)+c;
      shadeIt++;
    }
  }
  else{
    // Bring the tangent columns into physical-pixel units.
    if(family!=4 && exponent!=0.){
      float k=exp2(exponent);dz*=k;dy*=k;exponent=0.;
    }
    // Continue to a common potential for the active map. A radius-two
    // cutoff in the colour path used to draw its own circular bands.
    for(int k=0;k<8;k++){
      if(dot(z,z)>=(family==6?1.e8:1.e12))break;
      if(max(max(abs(dz.x),abs(dz.y)),max(abs(dy.x),abs(dy.y)))>1.e13){
        dz*=1.e-5;dy*=1.e-5;
      }
      if(family==3){
        vec2 f=sign(z+vec2(1.e-30));
        dz*=f;dy*=f;z=abs(z);
      }else if(family==5){z.y=-z.y;dz.y=-dz.y;dy.y=-dy.y;}
      vec2 d=2.*z,f=cmul(z,z);
      if(family==6){
        d=3.*f;f=cmul(f,z);
        if(u[3].x>3.5){d=4.*f;f=cmul(f,z);}
      }
      if(family==3 || family==5)dy=cmul(d,dy)+vec2(0.,stepPx);
      dz=cmul(d,dz)+vec2(family==4?0.:stepPx,0);
      z=f+c;
      shadeIt++;
    }
    if(family==3 || family==5){
      // The ship and tricorn are not holomorphic. Pull the radius
      // gradient back through both columns of the real Jacobian.
      vec2 axis=normalize(z);
      vec2 g=vec2(dot(axis,dz),dot(axis,dy));
      dz=cmul(axis,vec2(g.x,-g.y));
    }
  }
  pixel=vec4(silver(z,dz,float(shadeIt),exp2(exponent)),1.);
}
