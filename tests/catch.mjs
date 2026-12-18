// Freeze the clock only within each synchronous input dispatch. The flight
// itself, steering, trigger, undo and replay use the ordinary browser paths.
import {webkit,chromium} from 'playwright-core'
import assert from 'node:assert/strict'
const b=process.env.CHROMIUM ? await chromium.launch({executablePath:process.env.CHROMIUM}) : await webkit.launch()
try {
 const p=await b.newPage({viewport:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true})
 await p.goto(process.env.AQ_URL || 'http://127.0.0.1:4183/',{waitUntil:'domcontentloaded'})
 await p.waitForFunction(()=>window.__aquariusBrot?.getSnapshot().framesRendered>0)
 await p.evaluate(()=>{
  const a=window.a=window.__aquariusBrot
  a.setPaused(true)
  window.touch=(type,id,x,y)=>a.brotCanvas.dispatchEvent(new PointerEvent('pointer'+type,
    {bubbles:true,button:0,buttons:type==='up'?0:1,pointerId:id,pointerType:'touch',clientX:x,clientY:y}))
  window.first=[a.simStep,a.stateDigest()]
 })
 for(const [depth,remaining,lift,x,down] of [
   [35.5,.25,false,195,false],[119.5,.87,true,198,false],
   [154.5,.47,false,203,true],[191,.65,false,195,false],
   [197,.31,true,191,true],[209,.5,false,195,false]
 ]){
  await p.evaluate(([d,x,down])=>{
   a.zoomAt(.5,.5,10**(d-a.getSnapshot().log10Zoom))
   touch('down',1,195,422)
   window.nextMove=[x,down?686:215]
  },[depth,x,down])
  await p.waitForFunction(()=>a.dive!==null)
  await p.evaluate(()=>touch('move',1,...nextMove))
  await p.waitForFunction(([d,down])=>a.dive&&(d===209?
    a.log10Zoom===a.precisionLimit()&&a.dive.previousLog===a.log10Zoom:
    down?a.dive.speed<-3.9:a.dive.speed>8.8),[depth,down])
  const out=await p.evaluate(([d,remaining,lift])=>{
   const [x,y]=nextMove, qx=(x+327)*.5/390,qy=(y+228)*.5/844
   const before=a.stateDigest(),t=a.simStep,clock=a.computer.tickCount
   const get=a.computer.untilNextTick
   let frame
   try{
    a.computer.untilNextTick=()=>remaining/.06
    frame=a.displayInput(true,false)
    if(lift)touch('up',1,x,y)
    else touch('down',2,327,228)
   }finally{a.computer.untilNextTick=get}
   const [dx,dy]=a.offsetAt(qx,qy,frame.log10Zoom)
   const re=frame.centerReQ+dx,im=frame.centerImQ+dy
   const correct=a.log10Zoom===frame.log10Zoom&&a.centerReQ===frame.centerReQ&&a.centerImQ===frame.centerImQ
   const anchor=lift||a.pinch.re===re&&a.pinch.im===im&&a.pinch.log===frame.log10Zoom
   const after=a.stateDigest(),changes=a.simStep-t,rawClock=a.computer.tickCount===clock
   if(!lift){
    touch('move',2,327,228)
    touch('up',2,327,228)
    touch('up',1,x,y)
   }
   const stable=after===a.stateDigest()
   a.stepExact(-changes)
   const undo=a.stateDigest()===before
   a.stepExact(changes)
   const redo=a.stateDigest()===after
   a.stepExact(-12-a.simStep)
   a.stepExact(t+changes+12)
   const cold=a.stateDigest()===after
   a.stepExact(first[0]-a.simStep)
   return {correct,anchor,stable,rawClock,undo,redo,cold,initial:first[1]===a.stateDigest(),changes}
  },[depth,remaining,lift])
  console.log(depth,lift?'lift':'pinch',JSON.stringify(out))
  assert.equal(out.changes,depth===209?0:1)
  assert.ok(Object.values(out).slice(0,-1).every(Boolean))
 }
 console.log('PASS exact catches, stationary pinch, releases and full replay')
} finally {await b.close()}
