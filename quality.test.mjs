import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {PNG} from 'pngjs'
import {chromium} from 'playwright-core'
import {difference} from './motion.mjs'
import {localize} from './quality-repair.mjs'
import {verify} from './quality.mjs'
function image(n){return PNG.sync.write({width:2,height:1,data:Buffer.from([0,0,0,255,n,0,0,255])})}
test('pixel comparison tolerance and difference image',()=>{
 assert.equal(difference(image(0),image(16)).similarity,100)
 const {similarity,diff}=difference(image(0),image(17))
 assert.equal(similarity,50)
 assert.deepEqual([...PNG.sync.read(diff).data.slice(4)],[255,98,75,255])
})
const url='https://sample.invalid/'
function context(){
 return {j:{},files:{'package.json':fs.readFileSync('work/quality-runtime/package.json'),'capture.json':Buffer.from('{"files":[]}')},observed:new Map([[url+'hero.png','image']]),pages:[{url}]}
}
test('only rewrite saved image references and leave navigation and scripts alone',()=>{
 const data=context(),k='public/__capture/page-1.html'
 const fixture='<a href="'+url+'hero.png">go</a><script>let x="'+url+'hero.png"</script>'
 data.files[k]=Buffer.from(fixture+'<img src="'+url+'hero.png">')
 assert.deepEqual(localize(data),[])
 data.files['public/hero.png']=image(50)
 assert.equal(localize(data).length,1)
 assert.equal(data.files[k].toString(),fixture+'<img src="/hero.png">')
})
const ok=()=>({frames:[390,1024,1440].map(w=>({name:'page-1-'+w,similarity:100})),errors:[],warnings:[],missing:[],external:[],motion:[{actions:[]}]})
test('compile error retries once, permanent failure prevents packaging',async()=>{
 let n=0
 const out=await verify(context(),async()=>{if(++n===1)throw Error('simulated');return ok()})
 assert.equal(out.attempts.length,2)
 assert.equal(out.summary.build,'passed')
 let failures=0
 await assert.rejects(verify(context(),async()=>{failures++;throw Error('permanent')}),/failed twice/)
 assert.equal(failures,2)
})
test('missing media recovery re-checks the project, refusing unseen URLs',async()=>{
 const b=await chromium.launch({channel:'msedge'})
 try{
 const data=context(),calls=[]
 data.ctx=await b.newContext({serviceWorkers:'block'})
 const img=image(25)
 await data.ctx.route('**/*',r=>{
  calls.push(r.request().url())
  return r.fulfill({contentType:'image/png',body:img})
 })
 let n=0
 const out=await verify(data,async files=>{
  if(++n===1)return {...ok(),missing:['/hero.png','/unknown.png']}
  assert.deepEqual(files['public/hero.png'],img)
  assert.equal(JSON.parse(files['capture.json']).files[0].file,'/hero.png')
  return {...ok(),missing:['/unknown.png']}
 })
 assert.deepEqual(calls,[url+'hero.png'])
 assert.equal(out.summary.attempts,2)
 assert.equal(out.summary.review,true)
 assert.deepEqual(out.summary.missing,['/unknown.png'])
 assert.equal(out.summary.repairs.length,1)
 }finally{await b.close()}
})
test('partial media and bundle-declared variants are recovered only in known media trees',async()=>{
 const b=await chromium.launch({channel:'msedge'})
 try{
  const data=context(),calls=[],base='/media/gallery/video/scene/'
  data.ctx=await b.newContext({serviceWorkers:'block'})
  data.interactive=true
  data.files['public/main.js']=Buffer.from('const names=["first-clip#video","other-clip#video"]')
  data.observed.set(url.slice(0,-1)+base+'first-clip.webm','media')
  await data.ctx.route('**/*',r=>{
   calls.push(new URL(r.request().url()).pathname)
   return r.fulfill({contentType:'video/webm',body:Buffer.alloc(15346239,19)})
  })
  let n=0
  const out=await verify(data,async files=>{
   assert.equal(files['public'+base+'first-clip.webm'].length,15346239)
   if(++n===1)return {...ok(),missing:[base+'other-clip.webm',base+'unknown-clip.webm','/another/root/video/scene/other-clip.webm']}
   assert.equal(files['public'+base+'other-clip.webm'].length,15346239)
   return ok()
  })
  assert.deepEqual(calls,[base+'first-clip.webm',base+'other-clip.webm'])
  assert.equal(out.summary.repairs.length,2)
 }finally{await b.close()}
})
