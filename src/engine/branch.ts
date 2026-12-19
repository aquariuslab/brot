// A local address for a hold away from the opening spiral. A repelling
// two-cycle obeys z^2 + z + c + 1 = 0. Solve that identity at the point
// chosen by the existing potential search, retaining its whole prefix.
// A chart is disposable. Reentry derives it from the existing two axes.
const Q=864n,one=1n<<Q,guard=128n,span=1n<<150n
const abs=(x:bigint)=>x<0n?-x:x
const round=(x:bigint)=>(x+(1n<<(guard-1n)))>>guard
type Tail={re:bigint,im:bigint,prefix:number,x:bigint,y:bigint,d:bigint,e:bigint}
let tail:Tail|undefined
function trace(a:bigint,b:bigint,end:number,detect=false){
 let x=0n,y=0n,d=0n,e=0n
 for(let k=1;k<=end;k++){
   const nx=a+((x*x-y*y)>>Q),ny=b+((x*y)>>(Q-1n))
   const nd=one+((x*d-y*e)>>(Q-1n)),ne=(x*e+y*d)>>(Q-1n)
   x=nx;y=ny;d=nd;e=ne
   if(x*x+y*y>4n*one*one)return {exit:k}
   // At most 465 significant bits can be consumed by the derivative.
   // Leave enough accurate limbs for both a return and cold recovery.
   if(abs(d)+abs(e)>one<<465n)return
   if(detect&&k>=8){
     const u=a+x+one+((x*x-y*y)>>Q),v=b+y+((x*y)>>(Q-1n))
     if(((abs(u)+abs(v))<<575n)<one+abs(d)+abs(e))return {near:k}
   }
 }
 return {x,y,d,e}
}
function refine(a:bigint,b:bigint,prefix:number,window:bigint):Tail|undefined{
 if(prefix<8)return
 let re=a<<guard,im=b<<guard
 const lx=4n*(re+one),ly=4n*im
 if(lx*lx+ly*ly<=one*one)return
 // Newton correction uses the analytic derivative of the full orbit.
 for(let step=0;step<16;step++){
   const z=trace(re,im,prefix)
   if(z?.x===undefined)return
   const {x,y,d,e}=z
   const u=re+x+one+((x*x-y*y)>>Q),v=im+y+((x*y)>>(Q-1n))
   const r=d+one+((x*d-y*e)>>(Q-1n)),s=e+((x*e+y*d)>>(Q-1n))
   const m=r*r+s*s
   if(!m)return
   const cx=((u*r+v*s)<<Q)/m,cy=((v*r-u*s)<<Q)/m
   if(abs(cx)+abs(cy)<=16n){
     if(abs(u)+abs(v)>(one>>232n))return
     const cr=round(re),ci=round(im)
     if(abs(cr-a)+abs(ci-b)>=window)return
     return {re:cr,im:ci,prefix,x,y,d,e}
   }
   re-=cx;im-=cy
 }
}
export function acquire(re:bigint,im:bigint,log:number){
 // Keep a further fifteen bits below the current field of view. At
 // these magnifications even a 16K-wide view retains subpixel aim.
 const bits=Math.floor(log*Math.LOG2E*Math.LN10)
 if(bits<120||bits>=450)return
 const end=trace(re<<guard,im<<guard,16384)?.exit
 if(!end)return
 for(const n of [2,1,3]){
   const found=refine(re,im,end-n,1n<<BigInt(736-bits-15))
   if(found){
     // The same cycle can solve the identity at many later iterates.
     // Derive its first appearance from the rounded axes on both paths.
     const root=locate(found.re,found.im)
     if(root&&found.re===root.re&&found.im===root.im){
       tail=root
       return {re:root.re,im:root.im,log}
     }
   }
 }
}
export function recover(re:bigint,im:bigint,cold:boolean){
 if(tail&&abs(re-tail.re)<span&&abs(im-tail.im)<span)return tail
 if(!cold)return
 const root=locate(re,im)
 if(root&&abs(re-root.re)<span&&abs(im-root.im)<span)return tail=root
}
function locate(re:bigint,im:bigint){
 const p=trace(re<<guard,im<<guard,16384,true)?.near
 if(!p)return
 const found=refine(re,im,p,span*2n)
 if(found)return refine(found.re,found.im,p,span)

}
