import {readFileSync} from 'node:fs'
import {strict as A} from 'node:assert'
import {buildSync} from 'esbuild'
const compiled=buildSync({entryPoints:['src/engine/returnMap.ts'],bundle:true,format:'esm',write:false})
const {returnMap,shift,rootR,rootI,coordinate,readCoordinate}=await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].contents).toString('base64'))
import {computePixelScaleExp,computeBaseHalfHeight,q736ToWords,doubleExpToQ736} from '../src/engine/landmarks.ts'
const wasm=readFileSync('./public/space/softspace_brot.wasm')
const m=new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports
m.ss_v12_init();m.ss_brot_visit_ptr(4096)
const mem=m.memory.buffer,u=new Float64Array(mem,m.ss_brot_uniforms_ptr(),64)
const w=1206,h=2622
function view(z,pan=0,r=0,W=w,H=h){
 const {mant,exp}=computePixelScaleExp('mandelbrot',W,H,H,z)
 const x=doubleExpToQ736(pan*mant,exp+shift(z)),y=doubleExpToQ736(r*mant,exp+shift(z))
 u.fill(0);u.set([0,1,W,H,0,0,z,computeBaseHalfHeight('mandelbrot',W,H),Math.min(100000,256*Math.ceil((512+z*80)/256)),1,0,0,2,1.12,0,mant,exp,0,0,0,1,-704])
 q736ToWords(rootR,new Uint32Array(mem,m.ss_brot_center_re_ptr(),25));q736ToWords(rootI,new Uint32Array(mem,m.ss_brot_center_im_ptr(),25))
 const skip=returnMap(u,rootR+x,rootI+y)
 A.equal(m.ss_v12_reference(0,9),9)
 m.ss_plate_refine(1)
 const p=m.ss_plate_prepare()
 A.ok(p,'no projection '+z)
 const lens=new Float32Array(mem,p,128),cmd=new Uint32Array(mem,p+512,27)
 A.equal(lens[116],1);A.equal(cmd[26],9);A.ok(lens.every(Number.isFinite))
 const probe=(a,b)=>{
  m.ss_brot_probe_pixel(a,b)
  const [iter,esc,smooth,distance]=new Float64Array(mem,m.ss_brot_probe_out_ptr(),8)
  return {iter,esc,smooth,distance}
 }
 return {lens,cmd,skip,mant,exp,x,y,probe,plane:new Float32Array(mem,cmd[1],1024)}
}
function exact(z,b){
 const Q=BigInt(-b.exp+164),unit=1n<<Q
 const prod=(x,y,a,c)=>[(x*a-y*c)>>Q,(x*c+y*a)>>Q]
 let x=rootR<<(Q-736n),y=rootI<<(Q-736n)
 for(let pass=0;pass<8;pass++){
   let a=0n,c=0n,d=0n,e=0n,l
   for(let i=1;i<=9;i++){
     let f=prod(a,c,d,e),g=prod(a,c,a,c)
     d=unit+2n*f[0];e=2n*f[1];a=g[0]+x;c=g[1]+y
     if(i===7)l=[a,c,d,e]
   }
   a-=l[0];c-=l[1];d-=l[2];e-=l[3]
   const q=d*d+e*e,xx=((a*d+c*e)<<Q)/q,yy=((c*d-a*e)<<Q)/q
   if(!xx&&!yy)break
   x-=xx;y-=yy
 }
 const t=Q-736n-BigInt(shift(z))
 const mx=BigInt(b.mant*2**52)<<(Q+BigInt(b.exp)-53n)
 const esc=(px,py)=>{
  const cx=x+(b.x<<t)+BigInt(2*px+1-w)*mx,cy=y+(b.y<<t)+BigInt(h-1-2*py)*mx
  let a=0n,c=0n,l=unit*unit*4n
  for(let i=0;i<b.skip+4096;i++){
   const v=a*a,j=c*c
   if(v+j>l)return i
   c=((2n*a*c)>>Q)+cy;a=((v-j)>>Q)+cx
  }
  return -1
 }
 return esc
}
// A direct bigint orbit independently refines z9=z7 and checks the
// actual escape iteration. Exercise both sides of the old depth stop.
let verified=0
const original=m.memory.buffer
for(const z of [208,208.001,209.33,220,245,256,300,312.25,400,512,768,999,1024,1249.75,2000,4096,1e4,1e5,1e6,1e9]){
 for(const [dx,dy] of [[0,0],[103.375,-72.875]]){
   const b=view(z,dx,dy),truth=z<=2000?exact(z,b):null
   A.equal(m.memory.buffer,original)
   A.ok(Number.isSafeInteger(b.skip))
   if(z>208){
     for(const [real,v] of [[true,rootR+b.x],[false,rootI+b.y]]){
       const address=coordinate(real,v,z,0,true)
       A.equal(readCoordinate(real,address,z),v)
       A.throws(()=>readCoordinate(real,address,z+2),RangeError)
     }
   }
   const n=z<=512?30:z<=1024?12:z<=2000?3:30
   for(let i=0;i<n;i++){
     const px=Math.floor(((i*13)%6+.5)*w/6),py=Math.floor(((i*3)%5+.5)*h/5)
     const p=b.probe(px,py)
     A.ok(Number.isSafeInteger(p.iter)&&p.iter>=b.skip)
     if(truth){A.equal(p.iter,truth(px,py),'escape order at '+[z,dx,dy,px,py]);verified++}
   }
 }
}
console.log('independent bigint escape orders',verified,'and exact address round trips through 10^1000000000')
