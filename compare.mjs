import {settle} from './ready.mjs'
import {chromium} from 'playwright-core'
import {PNG} from 'pngjs'
import fs from 'node:fs'
const base=process.env.PREVIEW_URL||'http://127.0.0.1:3000'
const playback=fs.existsSync('capture.json')
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>key.toUpperCase()!=='OPENAI_API_KEY'))
const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge',env})
try{
 const results=[]
 for(const f of fs.readdirSync('reference')){
  const m=f.match(/^page-(\d+)-(\d+)\.png$/)
  if(!m)continue
  const width=+m[2],url=base+(m[1]==='1'?'/':'/page-'+m[1])
  const p=await browser.newPage({viewport:{width,height:900},serviceWorkers:'block'})
  const errors=new Set(),external=new Set(),missing=new Set()
  p.on('pageerror',e=>errors.add(e.message.replace(/https?:\/\/\S+/g,'[url]').slice(0,160)))
  p.on('response',r=>{if(r.status()>=400)missing.add(new URL(r.url()).pathname)})
  p.on('console',m=>{if(m.type()==='error')for(const hit of m.text().matchAll(/https?:\/\/([a-z0-9.\-]+)/gi))if(hit[1]!==new URL(base).hostname)external.add(hit[1])})
  await p.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin===new URL(base).origin)return r.continue();external.add(u.hostname);return r.abort()})
  const res=await p.goto(url,{waitUntil:'domcontentloaded'})
  if(!res.ok())throw Error('Preview returned '+res.status())
  if((await settle(p,playback?8500:900)).loading)errors.add('Loading screen still visible')
  const a=PNG.sync.read(fs.readFileSync('reference/'+f))
  const c=PNG.sync.read(await p.screenshot({path:'reference/render-'+f,animations:'disabled'}))
  const diff=new PNG({width,height:900})
  let changed=0
  for(let k=0;k<a.data.length;k+=4){
   const bad=[0,1,2].some(n=>Math.abs(a.data[k+n]-c.data[k+n])>12)
   if(bad)changed++
   diff.data.set(bad?[240,35,90,255]:[a.data[k],a.data[k+1],a.data[k+2],65],k)
  }
  fs.writeFileSync('reference/diff-'+f,PNG.sync.write(diff))
  const state=await p.evaluate(()=>({height:document.documentElement.scrollHeight,sections:document.querySelectorAll('section').length,video:document.querySelectorAll('video').length,buttons:document.querySelectorAll('button').length}))
  const expected=playback?JSON.parse(fs.readFileSync('reference/'+f.replace('page-','state-').replace('.png','.json'))):null
  await p.mouse.move(width/2,440);await p.mouse.wheel(0,1050);await p.waitForTimeout(2200)
  const scrollY=await p.evaluate(()=>window.scrollY)
  const changedPercent=+(100*changed/(width*900)).toFixed(3)
  const difference=expected?Object.keys(expected).filter(k=>state[k]!==expected[k]):[]
  const review=!!(difference.length||changedPercent>1||missing.size||errors.size||(state.height>905&&scrollY===0))
  results.push({f,changedPercent,changed,total:width*900,scrollY,review,state,expected,difference,errors:[...errors],external:[...external],missing:[...missing]})
  await p.close()
 }
 console.table(results.map(({f,changedPercent,scrollY,review})=>({f,changedPercent,scrollY,review})))
 fs.writeFileSync('comparison.json',JSON.stringify(results,null,2))
 if(!results.length||results.some(r=>r.review))process.exitCode=1
}finally{await browser.close()}
