import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {archive,reservedPath} from './archive.mjs'
import {settle} from './ready.mjs'

const site='https://demo.example'
function response(path,kind,mime,body,verb='GET'){
 return {url:()=>new URL(path,site).href,status:()=>200,headers:()=>({'content-type':mime}),body:async()=>Buffer.from(body),
 request:()=>({resourceType:()=>kind,method:()=>verb,frame:()=>({parentFrame:()=>null})})}
}
test('only explicit Next static and public media requests get isolated rewrites',async()=>{
 const pack=archive(),out=new Map()
 await pack.record(response('/','document','text/html','<html><head></head></html>'),0)
 const allowed=[['/_next/static/chunks/page.2.js','script','application/javascript'],['/_next/static/media/a.woff2','font','font/woff2'],['/api/media/file/one.webp?v=1','image','image/webp'],['/_next/static/chunks/a.css','stylesheet','text/css']]
 for(const [path,type,mime] of allowed)await pack.observe(response(path,type,mime,'sample'),site)
 for(const p of ['/api/users/file.jpg','/api/media/file/private.json','/_next/data/m.json','/_next/image','/api/media/file/bad%2Fa.jpg','https://other.example/_next/static/chunks/m.js'])assert.equal(reservedPath(new URL(p,site),site),null)
 await pack.observe(response('/api/media/file/error.webp','image','text/html','error'),site)
 await pack.observe(response('/api/media/file/post.jpg','image','image/jpeg','payload','POST'),site)
 const m=pack.write(new Map(),(f,b)=>out.set(f,b))
 assert.equal(Object.keys(m.assetRoutes).length,allowed.length)
 for(const [url] of allowed){
  const key=url.split('?')[0]
  assert.equal(m.assetRoutes[key],'/__source'+key)
  assert(out.has('public/__source'+key))
  assert(!out.has('public'+key))
 }
 const config=(await import('data:text/javascript;base64,'+Buffer.from(out.get('next.config.mjs')).toString('base64'))).default
 assert.equal((await config.rewrites()).beforeFiles.length,allowed.length+1)
})
test('dynamic chunks declared in JS are picked up at the correct original path',async()=>{
 const pack=archive()
 await pack.observe(response('/_next/static/chunks/main.js','script','text/javascript','import("./lazy.js"); const other="static/chunks/deferred.js"'),site)
 let calls=[]
 await pack.supplement({url:()=>site+'/',evaluate:async(fn,urls)=>{if(urls)calls=urls;return []}})
 assert(calls.includes(site+'/_next/static/chunks/lazy.js'))
 assert(calls.includes(site+'/_next/static/chunks/deferred.js'))
})
test('extensionless webfonts get stable local URLs and working stylesheet references',async()=>{
 const p=archive(),assets=new Map(),font='https://cdn.example/abc/v1?id=8'
 await p.record(response('/','document','text/html','<link rel="stylesheet" href="https://cdn.example/a.css">'),0)
 await p.observe(response('https://cdn.example/a.css','stylesheet','text/css','@font-face{src:url("'+font+'")}'),site)
 await p.observe(response(font,'font','font/woff2','samplefont'),site)
 const m=p.write(new Map(),(f,b)=>assets.set(f,String(b)))
 const local=m.localized.find(x=>x.path.endsWith('.woff2'))
 assert(local)
 assert(assets.get('public'+m.localized.find(x=>x.path.endsWith('.css')).path).includes(local.path))
})
test('readiness detects a loading overlay and waits through its dismissal',async()=>{
 const b=await chromium.launch({channel:'msedge'})
 try{
  const p=await b.newPage()
  await p.setContent('<html data-loading><body><div class="site-preloader" style="position:fixed;inset:0"></div></body></html>')
  await p.evaluate(()=>{setTimeout(()=>{document.documentElement.removeAttribute('data-loading');document.querySelector('.site-preloader').remove();document.body.innerText='Ready'},450)})
  const {loading}=await settle(p,0)
  assert.equal(loading,false)
  assert.equal(await p.locator('body').innerText(),'Ready')
 }finally{await b.close()}
})
import {pageData,componentBytes,localStyles} from './page-data.mjs'
import {gallery} from './media-gallery.mjs'

test('component payloads preserve nonbreaking spaces, punctuation, Unicode and length-prefixed rows',()=>{
 const good=Buffer.from('0:["STICK BY\u00a0YOU — Let’s"]\n')
 const damaged=Buffer.from('0:["STICK BYÂ\u00a0YOU â€” Letâ€™s"]\n')
 assert.deepEqual(componentBytes(damaged),good)
 assert.deepEqual(componentBytes(good),good)
 const url='https://cdn.example/face.css'
 const sized=JSON.stringify(url)
 const row='5:T'+Buffer.byteLength(sized).toString(16)+','+sized
 const input=Buffer.from(row+'6:HL['+sized+',"style"]\n')
 assert.equal(localStyles(input,new Map([[url,'/styles.css']])).toString(),row+'6:HL["/styles.css","style"]\n')
})
test('component replay includes only exact captured page GET requests, excluding requests with authorization',async()=>{
 const a=archive(),files=new Map()
 await a.record(response('/','document','text/html','<html><head></head></html>'),0)
 for(const [path,headers] of [['/?_rsc=good',{rsc:'1'}],['/other?_rsc=other',{rsc:'1'}],['/?_rsc=private',{rsc:'1',authorization:'x'}],['/?query=1&_rsc=test',{rsc:'1'}],['/?_rsc=notComponent',{}]]){
  const r=response(path,'fetch','text/x-component','1:"app"\n')
  r.request=()=>({method:()=>'GET',headers:()=>headers})
  await a.observe(r,site)
 }
 const result=a.write(new Map(),(key,bytes)=>files.set(key,bytes))
 assert.deepEqual(result.pageRecords.map(r=>r.query),['good'])
 assert(files.get('public/__capture/page-1.html').includes('page-data.js'))
 assert(files.has('public'+result.pageRecords[0].file))
})
test('gallery visits only indexed media buttons and skips forms, purchases and links',async()=>{
 const b=await chromium.launch({channel:'msedge'})
 try{
  const p=await b.newPage()
  await p.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<div><button type="button" data-index="a" data-model="a.glb" class="is-active">One</button><button type="button" data-index="b" data-model="b.glb">Two</button><button type="button" data-index="c" data-card="c.jpg">Buy</button></div><form><button type="button" data-index="a" data-showcase="a.jpg">Form</button><button type="button" data-index="b" data-showcase="b.jpg">Skip</button></form><a href="/shop">More</a>'}))
  await p.goto(site)
  await p.evaluate(()=>{window.selections=[];document.addEventListener('click',e=>window.selections.push(e.target.innerText))})
  assert.equal(await gallery(p),1)
  assert.deepEqual(await p.evaluate(()=>window.selections),['Two'])
 }finally{await b.close()}
})
