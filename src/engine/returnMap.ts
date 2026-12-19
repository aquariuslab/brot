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
export function origin(x:bigint,y:bigint,cold=false) {
  const a=x-rootR,b=y-rootI;
  if((a<0n?-a:a)<(1n<<150n)&&(b<0n?-b:b)<(1n<<150n))return original;
  return recover(x,y,cold);
}
export function atRoot(x:bigint,y:bigint){
  const point=origin(x,y);
  return point?.re===x&&point.im===y;
}
export function chart(x:bigint,y:bigint,z:number) {
  return z>onset && !!origin(x,y,true);
}
export function rechart(v:bigint,root:bigint,source:number,target:number) {
  const d=v-root;
  if(!d)return root;
  const diff=shift(target)-shift(source);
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
  const lambda=fix(4n*(c.x+one),4n*c.y);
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
  const point=origin(re,im,true);
  if(!point)throw RangeError("unresolved return point");
  const {lambda,first,rate,bits}=dynamics(point);
  const unit=2**(-736-shift(z)-exp)/mant;
  const dx=Number(re-point.re)*unit,dy=Number(im-point.im)*unit;
  const disk=Math.max(1,w+h+Math.abs(dx)+Math.abs(dy));
  const count=Math.max(1,Math.floor((-exp-Math.log2(disk)-108-bits)/rate));
  if(!Number.isSafeInteger(2*count+100000))throw RangeError("return order exceeds the exact integer range");
  return {dx,dy,count,first,lambda,point,skip:2*count+point.prefix-7};
}
export function returnMap(u:Float64Array,re:bigint,im:bigint){
  const mant=u[15],exp=u[16],z=u[6];
  const {dx,dy,count,first,lambda,point,skip}=returnEntry(mant,exp,z,u[2],u[3],re,im);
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
  u[8]=Math.min(100000,Math.max(2048,u[8]-skip));
  if("x" in point){
    // Preserve the two cycle points as non-overlapping binary64 pairs.
    const split=(slot:number,x:bigint)=>{
      const hi=Number(x);
      u[slot]=hi*2**-864;u[slot+2]=Number(x-BigInt(hi))*2**-864;
    };
    split(43,point.x);split(44,point.y);
    split(47,-(1n<<864n)-point.x);split(48,-point.y);
    u[63]=2;
  }
  u[4]=Number(point.re)*2**-736;u[5]=Number(point.im)*2**-736;
  u[16]=-1024; // the remaining additive dc is below the optical precision.
  return skip;
}
