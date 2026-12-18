import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
// The sequential oracle is deliberately independent of the first-return law.
// Recreate the full fixture with node tests/phase_reference.mjs.
const shots=JSON.parse(readFileSync('tests/phase_reference.json','utf8'))
const wasm=readFileSync('public/space/softspace_brot.wasm')
const mod=new WebAssembly.Module(wasm)
assert.equal(WebAssembly.Module.imports(mod).length,0)
const ex=new WebAssembly.Instance(mod).exports
const capacity=1024, v=ex.ss_brot_visit_ptr(capacity*4), r=ex.ss_v12_registers()
assert.ok(v&&r)
const fields=()=>new Uint32Array(ex.memory.buffer,r,68)
const state=()=>fields().slice()
const size=()=>4*(new Uint32Array(ex.memory.buffer,v,1)[0]-12)
const pin=()=>ex.br_visit_pin(v,r,capacity)
const open=(id,expect)=>{
  assert.equal(ex.br_visit_open(v,r,id,capacity),1)
  assert.deepEqual(fields(),expect)
}
const walk=(dir,n)=>assert.ok(ex.br_visit_walk(v,r,dir,n)>=0)
for(let j=0;j<64;j++)fields()[j]=Math.imul(j+1,0x9e3779b9)
ex.br_visit_init(v,r)
const first=state()
let at=0
for(const {n,phase} of shots){
  assert.equal(ex.br_visit_phase(v,r,n-at,capacity),1)
  const value=new DataView(ex.memory.buffer,r+256,8).getFloat64(0,true)
  assert.equal(value,phase)
  assert.deepEqual([...fields().slice(66)],[n,n])
  assert.equal(size(),44)
  at=n
}
const last=state(),tip=pin()
walk(-1,at);assert.deepEqual(fields(),first)
walk(1,4096)
const middle=state(),mid=pin(),bytes=size()
assert.ok(tip&&mid&&tip!==mid)
for(let i=0;i<10000;i++)assert.equal(pin(),mid)
assert.equal(size(),bytes)
const next=new Uint32Array(ex.memory.buffer,r+272,68)
next.set(middle);next[7]^=0x80000001;next[67]++
const fork=next.slice()
assert.equal(ex.br_visit_commit(v,r,capacity),1)
const other=pin()
assert.ok(other&&other!==mid&&other!==tip)
ex.memory.grow(1)
open(tip,last);open(mid,middle);open(other,fork)
walk(-1,1);assert.deepEqual(fields(),middle)
walk(-1,4096);assert.deepEqual(fields(),first)
open(tip,last)
assert.equal(ex.br_visit_open(v,r,0,capacity),0)
assert.deepEqual(fields(),last)
console.log('All 68 words restored through',at,'phase updates, a split, 10000 repeat pins and memory growth')
