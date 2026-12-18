// Each accepted trajectory depends on the pose, seed and preceding RNG
// state. No trajectory reads the density. An address can therefore be
// observed in its original addition order without keeping the rest of a
// field. Two halo rows on each side contain the entire tone stencil.
const bytes=65536, fields=124*bytes, stride=Math.floor(640*bytes/24)
type Band={band:number,minIter:number,maxIter:number,proposals:number}
type Slice={from:number,rows:number,y0:number,y1:number}
type Answer={workerId:number,accepted:number,orbits:number,ptr:number}
type Observer={
  progress:(wave:number,accepted:number,proposals:number,actual:number)=>void
  plate:(wave:number,norm:readonly number[],actual:number)=>void
  failure:(e:unknown)=>void
}
export class ParentDensity {
  private sequence=0
  private revision=0
  private painted=-1
  private stopped=false
  private running=false
  private windows:Slice[]=[]
  private current=0
  private wave=0
  private visible=0
  private accepted=0
  private requested=0
  private executions=0
  private norms:number[]=[]
  private step:number
  private sample:number
  private count:number
  private end:number
  private ledger:Uint32Array
  private sort:Float32Array
  private table:Float32Array[]
  private strip:ImageData
  private generation:number
  constructor(
    private workers:Worker[],private memory:WebAssembly.Memory,
    work:number,receipt:number,session:number,private w:number,h:number,
    private seed:number,private specs:readonly Band[],private u:Float64Array,
    private ctx:CanvasRenderingContext2D,private observe:Observer
  ){
    this.generation=session
    this.end=144/workers.length
    this.count=w*h
    this.step=Math.max(1,Math.floor(this.count/140000))
    this.sample=this.count<=stride?0:Math.ceil(this.count/this.step)
    const rows=this.sample?Math.floor((stride-this.sample)/w)-4:h
    if(rows<1||w>65536||this.count>0xffffffff||![3,6].includes(workers.length))
      throw Error("Invalid density window")
    this.strip=new ImageData(w,Math.min(h,Math.floor(65536/w)))
    for(let y=0;y<h;y+=rows){
      const from=Math.max(0,y-2), y1=Math.min(h,y+rows)
      this.windows.push({from,rows:Math.min(h,y1+2)-from,y0:y,y1})
    }
    this.table=Array.from({length:6},(_,i)=>new Float32Array(memory.buffer,fields+4*stride*i,stride))
    this.ledger=new Uint32Array(memory.buffer,receipt,288)
    this.sort=new Float32Array(memory.buffer,work,Math.ceil(this.count/this.step))
  }
  stop(){this.stopped=true}
  recolour(u:Float64Array){
    this.u=u
    this.revision++
    this.start()
  }
  start(){
    if(this.stopped||this.running)return
    this.running=true
    this.run().catch(e=>{if(!this.stopped)this.observe.failure(e)})
      .finally(()=>{this.running=false})
  }
  // Every store finishes before acknowledgement. Cancellation stops
  // issuance. The next owner waits for this barrier even on early return.
  private all(make:(lane:number)=>object|null){
    const id=++this.sequence,session=this.generation
    return Promise.all(this.workers.map((worker,lane)=>{
      const payload=make(lane)
      if(!payload)return null
      return new Promise<Answer>((resolve,reject)=>{
        function clear(){
          worker.removeEventListener('message',message)
          worker.removeEventListener('error',failure)
        }
        function failure(){clear();reject(Error("Brot lane failed"))}
        function message(e:MessageEvent){
          const q=e.data
          if(q.type!=='folded'||q.session!==session||q.id!==id||q.workerId!==lane)return
          clear()
          if(q.error)reject(Error(q.error))
          else resolve(q)
        }
        worker.addEventListener('message',message)
        worker.addEventListener('error',failure)
        worker.postMessage({...payload,type:'fold',session,id})
      })
    }))
  }
  private async run(){
    // A reset is queued behind the entire previous command stream,
    // including stale writers from the last gesture, on every worker.
    if(!this.wave){
      await this.all(()=>({op:'open',uniforms:this.u}))
      if(this.stopped)return
      this.ledger.fill(0)
      for(const plane of this.table){
        plane.fill(0,0,this.w*this.windows[0].rows)
        if(this.sample)plane.fill(0,stride-this.sample)
      }
    }
    while(!this.stopped){
      if(this.visible && this.visible===this.wave && this.painted!==this.revision){
        await this.draw()
        continue
      }
      if(this.wave===this.end)break
      await this.advance(this.wave,true)
      if(this.stopped)return
      const t=++this.wave
      this.observe.progress(t,this.accepted,this.requested,this.executions)
      if(t===1 || t%(this.end/4)===0){
        this.norms=[this.norm(2),this.norm(1),this.norm(0)]
        this.visible=t
        this.painted=-1
      }
    }
  }
  private async advance(j:number,novel:boolean){
    const m=this.workers.length,part=this.windows[this.current]
    const result=await this.all(i=>{
      const slot=m===6?i:i*2+Math.floor(j/24), k=j%24, spec=this.specs[slot]
      const lo=(this.seed^Math.imul(k+1,0x9e3779b1)^Math.imul(slot+1,0x85ebca6b))>>>0
      const hi=(Math.imul(spec.band+7,0xc2b2ae35)^Math.imul(k+13,0x27d4eb2f)^Math.imul(slot+3,0x165667b1))>>>0
      return {op:'advance',wave:j,slot,lo,hi,...spec,start:part.from*this.w,count:part.rows*this.w,
        step:novel&&this.sample?this.step:0}
    })
    if(this.stopped)return
    for(let i=0;i<m;i++){
      const a=result[i]!,index=2*(j*m+i)
      if(novel){
        this.ledger[index]=a.orbits
        this.ledger[index+1]=a.accepted
        this.accepted+=a.accepted
        this.requested+=this.specs[m===6?i:i*2].proposals
      }else if(this.ledger[index]!==a.orbits||this.ledger[index+1]!==a.accepted)
        throw Error('Different Metropolis prefix')
      this.executions++
    }
  }
  private norm(band:number){
    const a=this.table[band*2],b=this.table[band*2+1]
    const from=this.sample?stride-this.sample:0,end=this.sample?stride:this.count
    let n=0
    for(let j=from;j<end;j+=this.sample?1:this.step){
      const v=Math.fround(a[j]+b[j])
      if(v>1e-9)this.sort[n++]=v
    }
    if(!n)return 1
    this.sort.subarray(0,n).sort()
    return Math.max(1e-7,this.sort[Math.min(n-1,Math.floor(n*.996))])
  }
  private async draw(){
    const rev=this.revision,uniforms=this.u.slice()
    uniforms.set(this.norms,29)
    const w=this.w,m=this.workers.length,rows=Math.floor(65536/w)
    const dir=this.current===0?1:-1
    // Continue from the last completed window. Only the intervening
    // windows are regenerated, and the new samples stay untouched.
    for(let t=0;t<this.windows.length;t++){
      if(t)this.current+=dir
      const {from,rows:height,y0,y1}=this.windows[this.current]
      if(t){
        for(const plane of this.table)plane.fill(0,0,height*w)
        for(let j=0;j<this.wave;j++){
          await this.advance(j,false)
          if(this.stopped)return
        }
      }
      for(let base=y0;base<y1;base+=m*rows){
        const result=await this.all(i=>{
          const y=base+i*rows
          return y>=y1?null:{op:'light',from,height,y,end:Math.min(y1,y+rows),uniforms:base===y0?uniforms:null}
        })
        if(this.stopped)return
        for(let i=0;i<m;i++){
          const q=result[i]
          if(!q)continue
          const y=base+i*rows, h=Math.min(y1-y,rows)
          this.strip.data.set(new Uint8Array(this.memory.buffer,q.ptr,w*h*4))
          this.ctx.putImageData(this.strip,0,y,0,0,w,h)
        }
      }
    }
    if(this.stopped)return
    this.painted=rev
    if(rev===this.revision)this.observe.plate(this.wave,this.norms,this.executions)
  }
}
