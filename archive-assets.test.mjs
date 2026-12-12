import {test} from 'node:test'
import assert from 'node:assert/strict'
import {localPath,archive} from './archive.mjs'
const base='https://site.example'
test('asset names can contain Unicode, but separators and unsafe paths are rejected',()=>{
 const path=val=>localPath(base+val,base)
 for(const name of ['/a/b-c.js','/img/one — two.avif','/img/நிலா.png','/製品/test.woff'])assert.equal(path(encodeURI(name)),name)
 for(const name of ['/a%2Fb.png','/a%5Cb.png','/a%00.png','/a%zz.png','/aux.png','/img/a%3Ab.png','/a%2520b.png','/x%2e.png'])assert.equal(path(name),null)
 assert.equal(localPath('https://other.example/media.mp3',base),null)
})
test('interactive archive rewrites bundled scripts, styles and their font URLs',async()=>{
 const bundle=archive(),files=new Map(),cdn='https://cdn.example'
 const response=(url,kind,body)=>({
  url:()=>url,status:()=>200,headers:()=>({}),body:async()=>Buffer.from(body),
  request:()=>({resourceType:()=>kind,method:()=>'GET',frame:()=>({parentFrame:()=>null})})
 })
 await bundle.record(response(base,'document','<html><head><link href="'+cdn+'/app.css"></head><script src="'+cdn+'/app.js"></script></html>'),0)
 for(const data of [[cdn+'/app.js','script','window.loaded=true'],[cdn+'/app.css','stylesheet','@font-face{src:url(./font.woff2)}'],[cdn+'/font.woff2','font','sample'],['https://analytics.example/tag.js','script','tracking'],[base+'/sound.mp3','media','audio']])await bundle.observe(response(...data),base)
 const m=bundle.write(new Map(),(k,v)=>files.set(k,String(v)))
 assert.equal(m.localized.length,3)
 assert.ok(files.has('public/sound.mp3'))
 const doc=files.get('public/__capture/page-1.html')
 assert.ok(!doc.includes(cdn))
 for(const f of m.localized){
  assert.ok(files.has('public'+f.path))
  if(!f.path.endsWith('woff2'))assert.ok(doc.includes(f.path))
  else assert.ok(files.get('public'+f.path.replace('font.woff2','app.css')).includes(f.path))
 }
})
