// The opening point is the isolated root z9=z7, identified by the
// original q32.736 address. A chart stores the integer displacement in
// the same 25 words per axis, with a binary exponent from the zoom.
import {CURATED_LANDMARKS,decimalStringToQ736,q736ToDecimalString} from "./landmarks";
import {recover} from "./branch";
const spec=CURATED_LANDMARKS.mandelbrot[3];
export const rootR=decimalStringToQ736(spec.centerRe);
export const rootI=decimalStringToQ736(spec.centerIm);
export const onset=208;
export const shift=(z:number)=>z>onset?Math.floor(z*Math.LOG2E*Math.LN10)-640:0;
const original={re:rootR,im:rootI,prefix:7} as const;
// The two other named spirals have different critical itineraries.
// Keep their exact Q32.736 addresses, prefix derivative and first return.
// The seahorse satisfies z25=z24, the scepter satisfies z7=z5.
function named(index:number,prefix:number,fixed:boolean){
  const spec=CURATED_LANDMARKS.mandelbrot[index];
  const re=decimalStringToQ736(spec.centerRe),im=decimalStringToQ736(spec.centerIm);
  const a=re<<128n,b=im<<128n;
  let x=0n,y=0n,d=0n,e=0n;
  for(let j=0;j<prefix;j++){
    const u=a+((x*x-y*y)>>864n),v=b+((x*y)>>863n);
    const f=(1n<<864n)+((x*d-y*e)>>863n);
    e=(x*e+y*d)>>863n;d=f;x=u;y=v;
  }
  return {re,im,prefix,x,y,d,e,fixed};
}
const seahorse=named(2,24,true),scepter=named(4,5,false);
function near(x:bigint,y:bigint,p:{re:bigint,im:bigint},span=1n<<150n){
  const a=x-p.re,b=y-p.im;
  return a>-span && a<span && b>-span && b<span;
}
export function origin(x:bigint,y:bigint,cold=false) {
  if(near(x,y,original))return original;
  if(near(x,y,seahorse))return seahorse;
  if(near(x,y,scepter))return scepter;
  return recover(x,y,cold);
}
// The seahorse gains only 1.0387 per turn. Its ordinary reference
// fills before the address needs a new exponent. Fold the optical
// path first, preserving absolute coordinates for the signed visit.
export function opticalOrigin(x:bigint,y:bigint,z:number) {
  if(z>onset)return origin(x,y,true);
  if(z>=96 && near(x,y,seahorse,1n<<BigInt(746-Math.floor(z*Math.LOG2E*Math.LN10))))return seahorse;
}
export function atRoot(x:bigint,y:bigint){
  const point=origin(x,y);
  return point?.re===x&&point.im===y;
}
export function chart(x:bigint,y:bigint,z:number) {
  return z>onset && !!origin(x,y,true);
}
export function rechart(v:bigint,root:bigint,source:number,target:number,scale=shift) {
  const d=v-root;
  if(!d)return root;
  const diff=scale(target)-scale(source);
  if(diff>150)throw Error("point outside return chart");
  if(diff>=0)return root+(d<<BigInt(diff));
  if(diff< -153)return root;
  const m=BigInt(-diff),n=((d<0n?-d:d)+(1n<<(m-1n)))>>m;
  return root+(d<0n?-n:n);
}
export function readCoordinate(real:boolean,text:string,z:number) {
  if(text.startsWith("m.")){
    const m=/^m\.(re|im)(-?\d{1,224})([+-]\d{1,46})\*2\^-(\d{1,16})$/.exec(text);
    if(!m||m[1]!== (real?"re":"im")||z<=onset||+m[4]!==736+shift(z))
      throw RangeError("incompatible orbit address");
    return BigInt(m[2])+BigInt(m[3]);
  }
  if(!text.startsWith("s7."))return decimalStringToQ736(text);
  const match=/^s7\.(re|im)([+-]\d{1,46})\*2\^-(\d{1,16})$/.exec(text);
  if(!match || match[1]!== (real?"re":"im") || z<=onset || +match[3]!==736+shift(z))
    throw RangeError("incompatible s7 address");
  return (real?rootR:rootI)+BigInt(match[2]);
}
export function coordinate(real:boolean,q:bigint,z:number,digits:number,nested:boolean,base?:bigint) {
  if(!nested)return q736ToDecimalString(q,digits);
  if(base!==undefined&&base!==(real?rootR:rootI)){
    const d=q-base;
    return "m."+(real?"re":"im")+base+(d<0n?"":"+")+d+"*2^-"+(736+shift(z));
  }
  const delta=q-(real?rootR:rootI);
  return "s7."+(real?"re":"im")+(delta<0n?"":"+")+delta+"*2^-"+(736+shift(z));
}

// A normalized product is (x+i y) * 2^(e-192).
// All powering uses bounded integers. Never raise a floating scale to
// the absolute zoom, nor reduce orientation to a repeat counter.
type C={x:bigint,y:bigint,e:number};
const B=192n,one=1n<<B;
const fix=(x:bigint,y:bigint):C=>({x,y,e:0});
const add=(a:C,b:C)=>fix(a.x+b.x,a.y+b.y);
const mul=(a:C,b:C)=>fix((a.x*b.x-a.y*b.y)>>B,(a.x*b.y+a.y*b.x)>>B);
function ratio(a:C,b:C) {
  const r=b.x*b.x+b.y*b.y;
  return fix(((a.x*b.x+a.y*b.y)<<B)/r,((a.y*b.x-a.x*b.y)<<B)/r);
}
function product(a:C,b:C):C{
  const v=mul(a,b);
  const k=Math.floor(Math.log2(Math.max(Math.abs(Number(v.x)),Math.abs(Number(v.y)))))-192;
  return {x:v.x>>BigInt(k),y:v.y>>BigInt(k),e:a.e+b.e+k};
}
type Point=NonNullable<ReturnType<typeof origin>>;
function start(point:Point) {
  const c=fix(point.re>>544n,point.im>>544n),unit=fix(one,0n);
  let z=fix(0n,0n),d=z;
  if("x" in point){
    z=fix(point.x>>672n,point.y>>672n);
    d=fix(point.d>>672n,point.e>>672n);
  }else for(let i=0;i<7;i++){
    d=add(mul(add(z,z),d),unit);
    z=add(mul(z,z),c);
  }
  const next=add(mul(z,z),c);
  // D7+2m = lambda^m*(D7+H)-H, H=(2*z8+1)/(lambda-1).
  // A fixed point uses the same two slots, with derivative (2z)^2.
  const lambda="fixed" in point && point.fixed ? mul(add(z,z),add(z,z)) : fix(4n*(c.x+one),4n*c.y);
  const h=ratio(add(add(next,next),unit),fix(lambda.x-one,lambda.y));
  const rate=Math.log2(Math.hypot(Number(lambda.x),Number(lambda.y)))-192;
  const first=add(d,h);
  const bits=point===original?0:Math.ceil(Math.log2(Math.hypot(Number(first.x),Number(first.y)))-192);
  return {lambda,first,rate,bits};
}
const base=start(original);
let prior:Point,local:typeof base;
function dynamics(point:Point){
  if(point===original)return base;
  if(point!==prior){prior=point;local=start(point);}
  return local;
}
const tau=6283185307179586476925286766559005768394338798750211641949889n;
function angular(delta:bigint,freq:bigint) {
  return Number((delta*freq*(10n**57n))%tau)*1e-60;
}
export function returnEntry(mant:number,exp:number,z:number,w:number,h:number,re:bigint,im:bigint){
  const point=opticalOrigin(re,im,z)??origin(re,im,true);
  if(!point)throw RangeError("unresolved return point");
  const {lambda,first,rate,bits}=dynamics(point);
  const unit=2**(-736-shift(z)-exp)/mant;
  const dx=Number(re-point.re)*unit,dy=Number(im-point.im)*unit;
  const disk=Math.max(1,w+h+Math.abs(dx)+Math.abs(dy));
  const count=Math.max(1,Math.floor((-exp-Math.log2(disk)-108-bits)/rate));
  if(!Number.isSafeInteger(2*count+100000))throw RangeError("return order exceeds the exact integer range");
  return {dx,dy,count,first,lambda,point,remaining:point===seahorse?4096:2048,skip:2*count+point.prefix-7};
}
export function returnMap(u:Float64Array,re:bigint,im:bigint){
  const mant=u[15],exp=u[16],z=u[6];
  const {dx,dy,count,first,lambda,point,remaining,skip}=returnEntry(mant,exp,z,u[2],u[3],re,im);
  let a=first,b=lambda;
  for(let k=count;k>=1;k=Math.floor(k/2)){
    if(k%2)a=product(a,b);
    if(k>1)b=product(b,b);
  }
  const scale=BigInt(mant*2**52),factor=2**(exp+a.e-244);
  const put=(idx:number,q:bigint)=>{
    const m=q*scale,hi=Number(m);
    u[idx]=hi*factor;
    u[idx+2]=Number(m-BigInt(hi))*factor;
  };
  put(56,a.x);put(57,a.y);
  // Fringes have period six. The sky factor 0.52 = 13/25 makes
  // the full integer period 150. Carry the remaining absolute order
  // into the material hash and the two independent angular phases.
  const order=skip<16384?0:skip-skip%150;
  const n=BigInt(order);
  u[51]=order%65536;u[52]=Math.floor(order/65536)%65536;
  u[53]=angular(n,1274n);u[54]=angular(n,2511n);u[55]=order;
  u[60]=skip;u[61]=dx;u[62]=dy;u[63]=1;
  // The local budget counts only the continuation after the return.
  u[8]=Math.min(100000,Math.max(remaining,u[8]-skip));
  if("x" in point){
    // Preserve the two cycle points as non-overlapping binary64 pairs.
    const split=(slot:number,x:bigint)=>{
      const hi=Number(x);
      u[slot]=hi*2**-864;u[slot+2]=Number(x-BigInt(hi))*2**-864;
    };
    split(43,point.x);split(44,point.y);
    if("fixed" in point && point.fixed){
      split(47,point.x);split(48,point.y);
    }else{
      split(47,-(1n<<864n)-point.x);split(48,-point.y);
    }
    u[63]=2;
  }
  u[4]=Number(point.re)*2**-736;u[5]=Number(point.im)*2**-736;
  u[16]=-1024; // the remaining additive dc is below the optical precision.
  return skip;
}
