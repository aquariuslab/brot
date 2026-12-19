// The ship follows (x²-y², |2xy|)+c. Keep both real columns of
// dFⁿ/dc. The second row changes sign in the two folded quadrants.
import type {FractalFamilyId} from "./landmarks"
const Q=864n,U=1n<<Q,G=128n,span=1n<<136n
const abs=(x:bigint)=>x<0n?-x:x
const rounded=(x:bigint)=>(x+(1n<<(G-1n)))>>G
export function powerKind(f:FractalFamilyId){
 return f==="burning_ship"?-2:0
}
type J=[bigint,bigint,bigint,bigint]
type Root={re:bigint,im:bigint,kind:number,prefix:number,x:bigint,y:bigint,j:J,m:J}
let held:Root|undefined
function trace(a:bigint,b:bigint,last:number,detect=false){
 let x=0n,y=0n,r=0n,s=0n,t=0n,u=0n
 for(let n=0;n<=last;n++){
   const z=(x*x-y*y)>>Q;let w=(x*y)>>(Q-1n)
   let A=2n*x,B=-2n*y,C=-B,D=A
   if(w<0n){w=-w;C=-C;D=-D}
   const nx=z+a,ny=w+b
   const nr=U+((A*r+B*t)>>Q),ns=(A*s+B*u)>>Q
   const nt=(C*r+D*t)>>Q,nu=U+((C*s+D*u)>>Q)
   const gain=abs(nr)+abs(ns)+abs(nt)+abs(nu)
   if(x*x+y*y>4n*U*U||gain>(U<<512n))return {stop:n}
   if(detect&&n>=3&&((abs(nx-x)+abs(ny-y))<<575n)<gain+U)return {near:n}
   if(n===last)return {x,y,j:[r,s,t,u] as J,m:[A,B,C,D] as J,
     f:nx-x,g:ny-y,p:nr-r,q:ns-s,h:nt-t,k:nu-u}
   x=nx;y=ny;r=nr;s=ns;t=nt;u=nu
 }
}
function solve(kind:number,re:bigint,im:bigint,prefix:number,window:bigint):Root|undefined{
 let a=re<<G,b=im<<G
 for(let pass=0;pass<16;pass++){
   const v=trace(a,b,prefix)
   if(v?.x===undefined)return
   const {x,y,j,m,f,g,p,q,h,k}=v
   const den=p*k-q*h
   if(!den)return
   const dx=((k*f-q*g)<<Q)/den,dy=((p*g-h*f)<<Q)/den
   if(abs(dx)+abs(dy)<=16n){
     if(abs(f)+abs(g)>U>>224n||m[0]*m[0]+m[2]*m[2]<=BigInt(kind*kind)*U*U)return
     const cr=rounded(a),ci=rounded(b)
     if(abs(cr-re)+abs(ci-im)>=window)return
     return {re:cr,im:ci,kind,prefix,x,y,j,m}
   }
   a-=dx;b-=dy
   if(abs(a-(re<<G))+abs(b-(im<<G))>window<<(G+4n))return
 }
}
function locate(kind:number,re:bigint,im:bigint){
 const n=trace(re<<G,im<<G,768,true)?.near
 if(!n)return
 const first=solve(kind,re,im,n,span*2n)
 if(first)return solve(kind,first.re,first.im,n,span)
}
// A Q736 return owns a 136-bit neighbourhood. Once the field fits
// there, use its tangent for the optics, even while the camera still
// uses absolute Q736 coordinates. A cold visit recovers the same root.
export function powerLens(f:FractalFamilyId,log:number,re:bigint,im:bigint) {
 const kind=powerKind(f)
 if(!kind || log*Math.LOG2E*Math.LN10<=736-136)return
 return powerOrigin(kind,re,im,true)
}
export function powerOrigin(kind:number,re:bigint,im:bigint,cold=false){
 if(!kind)return
 if(held&&held.kind===kind&&abs(re-held.re)<span&&abs(im-held.im)<span)return held
 if(!cold)return
 const p=locate(kind,re,im)
 if(p&&abs(re-p.re)<span&&abs(im-p.im)<span)return held=p
}
export function powerAcquire(kind:number,re:bigint,im:bigint,log:number){
 if(!kind||log<5||log>145)return
 const window=1n<<BigInt(736-Math.floor(log*Math.LOG2E*Math.LN10)-15)
 const end=trace(re<<G,im<<G,768)?.stop
 if(!end)return
 for(const n of [2,1,3,4]){
   const t=solve(kind,re,im,end-n,window)
   if(!t)continue
   const q=locate(kind,t.re,t.im)
   if(q&&t.re===q.re&&t.im===q.im){
     held=q
     return {re:q.re,im:q.im,log}
   }
 }
}

// A two-column product has one shared binary exponent. At a fixed
// point the exact parameter derivative after k turns is
// L^k (D + (L-I)^-1) - (L-I)^-1. Transport only the first term
// once the remaining pixel translation lies below optical precision.
type Matrix={v:J,e:number}
function normal(m:J,e:number):Matrix {
 const k=Math.max(...m.map(x=>abs(x).toString(2).length))-1
 return {v:m.map(x=>x>>BigInt(k-192)) as J,e:e+k}
}
function product(x:Matrix,y:Matrix){
 const [a,b,c,d]=x.v,[r,s,t,u]=y.v
 return normal([a*r+b*t,a*s+b*u,c*r+d*t,c*s+d*u],x.e+y.e-384)
}
function tangent(p:Root){
 const [a,b,c,d]=p.m,[r,s,t,u]=p.j
 const det=(a-U)*(d-U)-b*c
 const h=(v:bigint)=>(v<<(Q+Q))/det
 const D=normal([r+h(d-U),s-h(b),t-h(c),u+h(a-U)],-864)
 const L=normal(p.m,-864)
 const rate=Math.log2(Math.hypot(Number(a),Number(c)))-864
 return {L,D,rate}
}
let prior:Root,transfer:ReturnType<typeof tangent>
export function powerSkip(p:Root,re:bigint,im:bigint,shift:number,mant:number,exp:number,w:number,h:number){
 if(prior!==p){transfer=tangent(p);prior=p}
 const {D,rate}=transfer
 const unit=2**(-736-shift-exp)/mant
 const x=Number(re-p.re)*unit,y=Number(im-p.im)*unit
 const radius=w+h+Math.abs(x)+Math.abs(y)
 const k=Math.floor((-exp-Math.log2(radius)-113-D.e)/rate)
 if(k<1||!Number.isSafeInteger(p.prefix+k+100000))throw RangeError("outside power return")
 return {k,radius}
}
export function powerMap(out:Float64Array,p:Root,re:bigint,im:bigint,shift:number){
 const mant=out[15],exp=out[16]
 const {k,radius}=powerSkip(p,re,im,shift,mant,exp,out[2],out[3])
 const {D,L,rate}=transfer
 function advance(a:Matrix,n:number){
   let b=L
   for(let i=n;i>0;i=Math.floor(i/2)){
     if(i%2)a=product(b,a)
     if(i>1)b=product(b,b)
   }
   return a
 }
 const a=advance(D,k),scale=BigInt(mant*2**52)
 const split=(i:number,j:number,q:bigint,e:number)=>{
   const hi=Number(q),s=2**e
   out[i]=hi*s;out[j]=Number(q-BigInt(hi))*s
 }
 for(let i=0;i<4;i++)split(56+i,39+i,a.v[[0,2,1,3][i]]*scale,-244)
 split(43,45,p.x,-864);split(44,46,p.y,-864)
 const px=(d:bigint)=>(d<<BigInt(244-736-shift-exp))/scale
 split(61,47,px(re-p.re),-192);split(62,48,px(im-p.im),-192)
 out[50]=exp+a.e
 // The two-float lens can start later than the two-double probe.
 // Start the nonlinear expression on a disk of order 2^-62.
 const later=Math.floor((-exp-Math.log2(radius)-62-a.e)/rate)
 const glass=advance(a,later)
 for(let i=0;i<4;i++)out[23+i]=Number(glass.v[[0,2,1,3][i]])*mant*2**-192
 out[27]=exp+glass.e;out[28]=later
 const skip=p.prefix+k
 out[60]=skip;out[63]=-1
 out[4]=Number(p.re)*2**-736;out[5]=Number(p.im)*2**-736
 out[8]=Math.max(2048,out[8]-skip);out[16]=-1024
 return skip
}
