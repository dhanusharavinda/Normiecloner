// Shared by the original and the offline preview. No form submissions or link navigation.
import {PNG} from 'pngjs'
export function difference(a,b){
 const A=PNG.sync.read(a),B=PNG.sync.read(b)
 if(A.width!==B.width||A.height!==B.height)return {similarity:0,dimensionMismatch:true}
 const data=Buffer.alloc(A.data.length)
 let count=0
 for(let i=0;i<data.length;i+=4){
  const bad=Math.max(Math.abs(A.data[i]-B.data[i]),Math.abs(A.data[i+1]-B.data[i+1]),Math.abs(A.data[i+2]-B.data[i+2]))>16
  if(bad)count++
  data[i]=bad?255:B.data[i]>>2;data[i+1]=bad?98:B.data[i+1]>>2;data[i+2]=bad?75:B.data[i+2]>>2;data[i+3]=255
 }
 return {similarity:Math.round((1-count/(A.width*A.height))*1000)/10,diff:PNG.sync.write({data,width:A.width,height:A.height},{deflateLevel:2})}
}
export {settle} from './ready.mjs'
export async function state(page){
 return page.evaluate(()=>{
  const tracker = window[Symbol.for('normie.canvasStats')]
  const all=[...document.querySelectorAll('body *')],nodes=[],canvases=[]
  for(const [i,e] of all.slice(0,4500).entries()){
   const r=e.getBoundingClientRect()
   if(!r.width||!r.height||r.top>=innerHeight||r.bottom<=0||r.left>=innerWidth||r.right<=0)continue
   const s=getComputedStyle(e)
   const id=e.localName+(e.id?'#'+e.id:'.'+[...e.classList].slice(0,2).join('.')).slice(0,76)
   if(e.localName==='canvas'&&e.checkVisibility({opacityProperty:true,visibilityProperty:true})){
    canvases.push({id,x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),buffer:[e.width,e.height],kind:tracker?.kind(e)||'canvas'})
   }
   if(nodes.length<120&&(s.transform!=='none'||s.opacity!=='1'||s.transitionDuration!=='0s'||s.animationName!=='none'||s.clipPath!=='none'||e.matches('a,button,h1,h2,canvas,video,[role=button]')))
    nodes.push({id,i,x:Math.round(r.x),y:Math.round(r.y),opacity:s.opacity,transform:s.transform.slice(0,140),clip:s.clipPath.slice(0,100),color:s.color,background:s.backgroundColor,animation:s.animationName.slice(0,80)})
  }
  if(tracker)canvases.push(...tracker.shadow())
  const content=document.body.innerText.trim().length
  return {y:Math.round(scrollY),height:document.documentElement.scrollHeight,nodes,canvases,animations:document.getAnimations().length,
   video:[...document.querySelectorAll('video')].slice(0,8).map(v=>({time:+v.currentTime.toFixed(2),playing:!v.paused,ready:v.readyState})),
   broken:[...document.images].filter(e=>e.currentSrc&&e.complete&&!e.naturalWidth).slice(0,12).map(e=>{try{return new URL(e.currentSrc).pathname.slice(-120)}catch{return 'image'}}),
   content,blank:!content&&!canvases.length&&!document.querySelector('svg,video,img')}
 })
}
export async function sample(page,save,recipe){
 const track={steps:[],actions:[],frames:[]}
 const frame=async(label,wait=0,shot=true)=>{
  if(wait)await page.waitForTimeout(wait)
  const s=await state(page)
  track.steps.push({label,...s})
  if(shot){
   const data=await page.screenshot({timeout:9000})
   save(label,data,s)
   track.frames.push(label)
  }
 }
 await frame('idle')
 const find=async enter=>page.evaluate(enter=>{
  const list=enter?[...document.querySelectorAll('button,[role=button],a,div,span')].filter(e=>e.childElementCount<3&&/^enter( site)?$/i.test(e.innerText?.trim())&&!e.closest('form,a[href]:not([href="#"]),[contenteditable]')):[...document.querySelectorAll('button,a,[role=button],nav li')]
  for(const e of list){
   const r=e.getBoundingClientRect(),x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2)
   if(r.width<12||r.width>innerWidth*.8||r.height<8||y<2||y>=innerHeight||!e.contains(document.elementFromPoint(x,y)))continue
   if(e.closest('form,[download],iframe')||/cookie|consent|accept|reject|privacy|agree|sign up|buy/i.test((e.innerText||'')+' '+e.className))continue
   return {x,y}
  }
  return null
 },enter)
 if(recipe?.enter??true){
  const point=await find(true)
  if(point){
   await page.mouse.click(point.x,point.y)
   track.enter=true; track.actions.push({name:'enter',...point})
   await frame('transition',400,false)
   await frame('entered',3500)
  }
 }
 track.enter=!!track.enter
 const target=recipe?recipe.target:await find(false)
 track.target=target
 if(target){
  track.actions.push({name:'hover',...target})
  await page.mouse.move(target.x,target.y,{steps:4})
  await frame('hover',450)
 }
 await page.mouse.move(720,454)
 await page.mouse.wheel(0,880)
 await frame('scrolling',240,false)
 await frame('wheel',1150)
 for(const [name,part] of [['middle',.5],['end',.92]]){
  await page.evaluate(f=>window.scrollTo({top:Math.round((document.documentElement.scrollHeight-innerHeight)*f),behavior:'instant'}),part)
  await page.waitForTimeout(1000)
  const remaining=await page.evaluate(f=>Math.round((document.documentElement.scrollHeight-innerHeight)*f)-window.scrollY,part)
  if(Math.abs(remaining)>140){
   await page.mouse.wheel(0,remaining)
   await page.waitForTimeout(1550)
  }
  // Smooth-scroll libraries may still be interpolating well after the wheel event.
  let last=await page.evaluate(()=>window.scrollY),stable=0
  for(let tick=0;tick<22&&stable<3;tick++){
   await page.waitForTimeout(210)
   const y=await page.evaluate(()=>window.scrollY)
   stable=Math.abs(y-last)<=1?stable+1:0
   last=y
  }
  await frame(name)
 }
 return track
}
export function tagCanvas(){
 const key = Symbol.for('normie.canvasStats')
 if (window[key]) return
 const contexts = new WeakMap()
 const refs = []
 // Renderers can create their context before appending the canvas to a closed
 // shadow root. Keep bounded weak references and only expose numeric metrics.
 function track(canvas, kind) {
  if (contexts.has(canvas)) return
  contexts.set(canvas, kind)
  if (refs.length < 128) {
   refs.push(new WeakRef(canvas))
  } else {
   const slot = refs.findIndex(ref => !ref.deref()?.isConnected)
   if (slot !== -1) refs[slot] = new WeakRef(canvas)
  }
 }
 function shadow() {
  const visible = []
  for (const ref of refs) {
   const canvas = ref.deref()
   if (!canvas?.isConnected || canvas.ownerDocument !== document || canvas.getRootNode() === document) continue
   if (!canvas.checkVisibility({opacityProperty:true,visibilityProperty:true})) continue
   const rect = canvas.getBoundingClientRect()
   if (!rect.width || !rect.height || rect.top >= innerHeight || rect.bottom <= 0 ||
       rect.left >= innerWidth || rect.right <= 0) continue
   visible.push({
    id: 'canvas',
    kind: contexts.get(canvas),
    x: Math.round(rect.x), y: Math.round(rect.y),
    w: Math.round(rect.width), h: Math.round(rect.height),
    buffer: [canvas.width,canvas.height],
   })
  }
  return visible
 }
 Object.defineProperty(window, key, {value: Object.freeze({kind: canvas => contexts.get(canvas), shadow})})
 const proto = HTMLCanvasElement.prototype
 const get = proto.getContext
 proto.getContext = function(type,...args) {
  const result = get.call(this,type,...args)
  if (result) track(this,String(type))
  return result
 }
 const transfer = proto.transferControlToOffscreen
 if (transfer) {
  proto.transferControlToOffscreen = function(...args) {
   const result = transfer.apply(this,args)
   track(this,'offscreen')
   return result
  }
 }
}
