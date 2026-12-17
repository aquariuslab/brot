#version 300 es
precision highp float;
precision highp int;
uniform vec4 u[32];
uniform highp sampler2D plane0;
out vec4 pixel;
vec2 cmul(vec2 a,vec2 b){return vec2(a.x*b.x-a.y*b.y,a.x*b.y+a.y*b.x);}
vec2 orbit(int i){return texelFetch(plane0,ivec2(i&255,i>>8),0).rg;}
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
vec4 referenceAt(int j){return texelFetch(plane0,ivec2(j&255,j>>8),0);}
vec3 silver(vec2 z,vec2 deriv,float n){
  float lm=log(max(1.00001,length(z)));
  float d=.94*lm*length(z)/max(1.e-32,length(deriv));
  float nu=n+1.-log2(lm);
  float w=exp(-max(0.,nu-u[4].x)/u[4].y);
  float edge=1./(1.+pow(d*(u[0].x==3.?3.:2.),2.4));
  float energy=u[3].y;
  float glow=1./(1.+d*.31+.004*d*d);
  vec2 normal=normalize(cmul(z,vec2(deriv.x,-deriv.y)));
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
  // Shade the escape potential itself. Attenuate fine interference
  // fringes analytically where the potential changes within one pixel.
  float band=log2(1.+d);
  float fringe=.5+.5*cos(1.32*nu+.55*band+phase);
  float sheet=exp(-.11*band*band);
  float grazing=pow(max(0.,1.-abs(facing-.61)*1.35),6.);
  float relief=pow(.5+.5*facing,3.);
  float narrow=exp(-.24*d);
  vec3 cool=mix(vec3(.006,.024,.089),vec3(.018,.28,.36),fringe);
  vec3 metal=mix(vec3(.58,.118,.019),vec3(1.42,.73,.265),.12+.88*relief);
  vec3 silk=mix(cool*.26,metal,smoothstep(.39,.97,fringe)*.73);
  if(u[0].y==1. || u[0].y==0.){
    vec3 filament=metal*(.95+1.08*relief)*ink+vec3(.98,.8,.53)*narrow*(.07+.32*grazing);
    vec3 pearl=vec3(.93,.98,1.)*ink*(.56+.8*relief)+vec3(.42,.81,1.)*narrow*.12;
    vec3 field=(cool*(.22+.58*relief)+silk*(.065+.19*ridge))*glow;
    field+=mix(vec3(.001,.004,.012),vec3(.003,.009,.016),relief)*(.3+.7*fringe);
    field+=sheet*(.04+.24*grazing)*(.42+.58*fringe)*vec3(.23,.58,.71);
    rgb=field+(u[0].y==1.?filament:pearl);
  }else rgb*=.63+.84*relief+.25*grazing;
  return pow(1.-exp(-1.64*max(vec3(0.),rgb)*energy),vec3(.45454545));
}
void main(){
  int family=int(u[0].x),limit=int(u[2].x);
  vec2 pos=gl_FragCoord.xy-.5*u[0].zw;
  if(family==3)pos.y=-pos.y;
  float stepPx=u[4].z;
  vec2 c=u[1].xy+pos*stepPx;
  vec2 z=vec2(0),dz=vec2(0);
  int i=0;
  if(family==4){z=c;c=u[2].zw;dz=vec2(stepPx,0);}
  if(family==0 && u[1].z<3.){
    float q=dot(c-vec2(.25,0),c-vec2(.25,0));
    if(q*(q+c.x-.25)<.25*c.y*c.y || dot(c+vec2(1,0),c+vec2(1,0))<.0625){pixel=vec4(0,0,0,1);return;}
  }
  if(u[4].w>1.){
    int start=int(u[5].z),last=int(u[4].w)-1;
    vec2 dc=stepPx*pos;
    vec2 q=pos*u[5].x;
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
    if(u[22].y>.5 || (u[1].z<12. && last-start>128)){
      vec4 pos2=vec4(pos,0,0);
      vec4 dc2=mul2(pos2,vec4(stepPx,0,u[5].w,0));
      vec4 q2=mul2(pos2,vec4(u[5].x,0,u[22].x,0));
      vec4 d2=vec4(0);
      for(int k=13;k>=6;k--){
        d2=add2(mul2(d2,q2),vec4(u[k].zw,u[k+8].zw));
        d2=add2(mul2(d2,q2),vec4(u[k].xy,u[k+8].xy));
      }
      d2=mul2(d2,q2);
      for(i=start;i<limit;i++){
        vec4 ref=referenceAt(j);
        vec4 z2=add2(ref,d2);z=z2.xy+z2.zw;
        if(dot(z,z)>4.)break;
        if(dot(z,z)<dot(d2.xy,d2.xy)||j>=last){d2=z2;j=0;ref=vec4(0);}
        dz=2.*cmul(z,dz)+vec2(stepPx,0);
        d2=add2(mul2(add2(2.*ref,d2),d2),dc2);
        j++;
      }
    }else{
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
    }
  }else{
    for(i=0;i<limit;i++){
      if(dot(z,z)>4.)break;
      if(family==3){
        dz*=sign(z+vec2(1.e-30));
        z=abs(z);
      }else if(family==5){z.y=-z.y;dz.y=-dz.y;}
      vec2 d=2.*z, f=cmul(z,z);
      if(family==6){
        d=3.*f;
        f=cmul(f,z);
        if(u[3].x>3.5){d=4.*f;f=cmul(f,z);}
      }
      dz=cmul(d,dz)+vec2(family==4?0.:stepPx,0);
      z=f+c;
    }
  }
  if(i==limit){pixel=vec4(0,0,0,1);return;}
  // Count the first crossing of radius two. Continue the escaping quadratic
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
  pixel=vec4(silver(z,dz,float(shadeIt)),1.);
}
