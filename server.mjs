import {siteOrigin,homePage,renderShell,publicAsset} from './metadata.mjs'
import {previewAPI} from './preview-server.mjs'
import {gallery} from './media-gallery.mjs'
import {sample,settle,tagCanvas} from './motion.mjs'
import {archive,localPath} from './archive.mjs'
import {emit} from './emit.mjs'
import {launchBrowser,devices} from './browser.mjs'
import {zipSync,strToU8} from 'fflate'
import fs from 'node:fs'
import http from 'node:http'
import dns from 'node:dns/promises'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {captureQueue} from './queue.mjs'
import {createStudio} from './studio.mjs'
process.chdir(import.meta.dirname)
process.env.TMP=process.env.TEMP=path.resolve('work')
fs.mkdirSync('downloads',{recursive:true})
const port=process.env.LOCAL_QA_TEST==='1'?4187:4177
const origin='http://127.0.0.1:'+port
const site=siteOrigin(origin)
const jobs=new Map()
fs.mkdirSync('work/history',{recursive:true})
const roots=[process.cwd()]
if(fs.existsSync('normie.local.json')){
 const {previousBuilds}=JSON.parse(fs.readFileSync('normie.local.json','utf8'))
 if(previousBuilds&&path.isAbsolute(previousBuilds)&&fs.existsSync(path.join(previousBuilds,'downloads')))roots.push(previousBuilds)
}
function rootFor(file){
 const root=roots.find(root=>fs.existsSync(path.join(root,'downloads',file)))
 if(!root)throw new Error('Missing project')
 return root
}
function pageOrigin(page, fallback){
 const current=page.url()
 return new URL(/^https?:\/\//i.test(current)?current:fallback).origin
}
function history(){
 const unique=new Map()
 for(const root of roots){
  for(const file of fs.readdirSync(path.join(root,'downloads')).filter(file=>/^[\w.-]+\.zip$/.test(file))){
   if(unique.has(file))continue
   const stat=fs.statSync(path.join(root,'downloads',file))
   let extra={}
   try{extra=JSON.parse(fs.readFileSync(path.join(root,'work/history',file+'.json'),'utf8'))}catch{}
   unique.set(file,{...extra,file,bytes:stat.size,created:stat.mtimeMs})
  }
 }
 return [...unique.values()].sort((a,b)=>b.created-a.created)
}
async function build(j,url,count,interactive){
 const bundle=interactive?archive():null
 const browser=await launchBrowser({args:['--disable-quic','--disable-background-networking']})
 try{
 const ctx=await browser.newContext({serviceWorkers:'block',acceptDownloads:false})
 await ctx.addInitScript(()=>{
 let seq=0; const original=HTMLCanvasElement.prototype.getContext
 HTMLCanvasElement.prototype.getContext=function(type,options,...args){
 this.__frameId ??= ++seq; return original.call(this,type,/webgl/.test(type)?{...options,preserveDrawingBuffer:true}:options,...args)
 }
 })
 const hosts=new Map(),records=[],observed=new Map(),sourceFailures=new Set()
 ctx.on('response',r=>{
  if(r.status()!==404||r.request().method()!=='GET'||sourceFailures.size>=200)return
  const u=new URL(r.url())
  if(u.origin===new URL(url).origin)sourceFailures.add(u.pathname)
 })
 await ctx.addInitScript(tagCanvas)
 const guard=async r=>{
 try{
 const u=new URL(r.request().url())
 if(!['https:','http:'].includes(u.protocol)||u.port||u.username||u.password||r.request().method()!=='GET')return r.abort()
 if(!hosts.has(u.hostname))hosts.set(u.hostname,dns.lookup(u.hostname,{all:true,family:4}).then(rows=>rows.map(r=>r.address)).then(a=>a.length&&a.every(ip=>! /^(0|10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168|100\.(6[4-9]|[78]\d|9\d|1[01]\d|12[0-7])|2[2-5]\d)\./.test(ip))).catch(()=>false))
 if(await hosts.get(u.hostname)){
  if(observed.size<5500&&['image','font','script','media','stylesheet','fetch'].includes(r.request().resourceType()))observed.set(u.href,r.request().resourceType())
  return r.continue()
 }
 }catch{}
 return r.abort()
 }
 await ctx.route('**/*',guard)
 await ctx.routeWebSocket('**/*',w=>w.close())
 const queue=[url],files={},assets=new Map(),pages=[]
 const put=(p,v)=>files[p]=typeof v==='string'?strToU8(v):v
 let bytes=0
 for(let i=0;i<queue.length;i++){
 const page=await ctx.newPage(),pending=[],frames=[]
 if(bundle)page.on('response',res=>pending.push(bundle.observe(res,pageOrigin(page,queue[i])).catch(()=>{})))
 j.page=i+1;j.total=queue.length; j.status='Opening page'
 page.on('response',res=>pending.push((async()=>{
 const u=res.url(),mime=res.headers()['content-type']||''
 const type=/^(video|audio)\//.test(mime)&&res.status()===200?'media':res.request().resourceType()
 if(type==='media'&&(res.status()!==200||Number(res.headers()['content-length'])>32000000))return
 if(!res.ok()||!['image','font','stylesheet','media'].includes(type)||assets.has(u)||bytes>60000000)return
 const data=await res.body()
 if(assets.has(u)||data.length>(type==="media"?32000000:12000000))return
 bytes+=data.length
 const ext=new URL(u).pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1]||res.headers()['content-type']?.split(';')[0].split('/')[1]?.split('+')[0]||'bin'
 assets.set(u,{data,type,name:'/assets/'+randomUUID()+'.'+ext.replace(/\W/g,'')})
 })().catch(()=>{})))
 for(const width of [390,1024,1440]){
 j.status='Reading layout at '+width+' px'
 await page.setViewportSize({width,height:900})
 if(width===390||interactive){
 const res=await page.goto(queue[i],{waitUntil:'domcontentloaded',timeout:35000})
 if(!res?.ok()||!res.headers()['content-type']?.includes('html'))throw Error('The site did not return a public page. It may require a sign-in or a browser check.')
 if(bundle&&width===1440)await bundle.record(res,i)
 }
 await page.evaluate(()=>document.querySelectorAll('img').forEach(x=>x.loading='eager'))
 const ready=await settle(page,width===390||interactive?8500:1800)
 if(ready.loading)(j.notes??=[]).push('Original page '+(i+1)+' still loading at '+width+' px')
 const shots=await page.evaluate(()=>Array.from(document.querySelectorAll('canvas')).map(c=>{
 try{if(c.width*c.height>6000000||!c.offsetWidth)return null;return [c.__frameId,c.toDataURL()]}catch{return null}
 }))
 shots.forEach(shot=>{if(!shot?.[0])return; const [k,data]=shot
 if(!data?.startsWith('data:image/png'))return
 const file='/assets/canvas-'+i+'-'+k+'-'+width+'.png'
 put('public'+file,Buffer.from(data.split(',')[1],'base64'))
 const media=width===390?'(max-width: 706px)':width===1024?'(min-width: 707px) and (max-width: 1231px)':'(min-width: 1232px)'
 frames.push('@media '+media+'{canvas[data-preview-frame="'+k+'"]{background-image:url("'+file+'")!important;background-size:100% 100%!important}}')
 })
 put('reference/state-'+(i+1)+'-'+width+'.json',JSON.stringify(await page.evaluate(()=>({height:document.documentElement.scrollHeight,sections:document.querySelectorAll('section').length,video:document.querySelectorAll('video').length,buttons:document.querySelectorAll('button').length}))))
 put('reference/page-'+(i+1)+'-'+width+'.png',await page.screenshot({animations:'disabled',timeout:10000}))
 }
 j.status='Gathering assets'
 const mediaUrls=await page.evaluate(()=>{
  const results=new Set()
  const push=value=>{try{const u=new URL(value,location.href);if(u.origin===location.origin&&!u.username&&!u.password&&/\.(?:mp3|ogg|wav|m4v|mp4|webm)$/i.test(u.pathname))results.add(u.href)}catch{}}
  document.querySelectorAll('audio,video,audio source,video source').forEach(e=>push(e.currentSrc||e.src))
  document.querySelectorAll('*').forEach(el=>{for(const {name,value} of el.attributes)if(name.startsWith('data-')&&/(audio|video|sound|src)/i.test(name))push(value)})
  return [...results].slice(0,8)
 })
 for(const url of mediaUrls){
 if(assets.has(url)||bytes>110000000)continue
 j.status='Saving media'
 try{
 const stream=await page.evaluateHandle(async u=>{
 const res=await fetch(u,{credentials:'omit',signal:AbortSignal.timeout(45000)})
 if(res.status!==200||Number(res.headers.get('content-length'))>40000000||!/^(video|audio)\//.test(res.headers.get('content-type')))return null
 return res.body.getReader()
 },url)
 const chunks=[];let size=0
 for(;;){
 const b64=await stream.evaluate(async reader=>{
 if(!reader)return null
 const blob=[];let len=0
 while(len<1000000){const {done,value}=await reader.read();if(done)break;blob.push(value);len+=value.length}
 if(!len)return ''
 return new Promise(resolve=>{const f=new FileReader();f.onload=()=>resolve(f.result.split(',')[1]);f.readAsDataURL(new Blob(blob))})
 })
 if(b64===null)break
 if(!b64){if(size&&!assets.has(url)){const ext=new URL(url).pathname.match(/\.(mp4|webm|mp3|ogg|wav|m4v)$/i)?.[1]||'mp4';assets.set(url,{data:Buffer.concat(chunks),type:'media',name:'/assets/'+randomUUID()+'.'+ext});bytes+=size}break}
 const data=Buffer.from(b64,'base64');size+=data.length;if(size>40000000)break;chunks.push(data)
 }
 await stream.dispose()
 }catch{}
 }
 await Promise.allSettled(pending.slice())
 if(bundle){
  j.status='Collecting touch layout assets'
  const mobile=await browser.newContext({...devices['iPhone 13'],deviceScaleFactor:1,serviceWorkers:'block',acceptDownloads:false})
  try{
   await mobile.route('**/*',guard)
   await mobile.routeWebSocket('**/*',w=>w.close())
   const phone=await mobile.newPage()
   phone.on('response',res=>pending.push(bundle.observe(res,pageOrigin(phone,queue[i])).catch(()=>{})))
   await phone.goto(queue[i],{waitUntil:'domcontentloaded',timeout:25000})
   await settle(phone,7600)
   await phone.evaluate(()=>{document.querySelectorAll('img').forEach(x=>x.loading='eager');window.scrollTo(0,document.documentElement.scrollHeight)})
   await phone.waitForTimeout(1100)
   await Promise.allSettled(pending.slice())
  }catch{bundle.warn('Touch layout could not be captured')}finally{await mobile.close()}
  j.status='Checking lazy resources'
  await bundle.supplement(page)

  const h=await page.evaluate(()=>document.documentElement.scrollHeight)
  for(let step=1;step<=Math.min(Math.ceil(h/760),25);step++){
   await page.evaluate(y=>window.scrollTo({top:y,behavior:'instant'}),step*760)
   await page.waitForTimeout(120)
  }
  await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}))
  await page.waitForTimeout(1700)
  await Promise.allSettled(pending.slice())
  for(const [u,a] of assets){
   const key=localPath(u,new URL(page.url()).origin)
   if(key&&a.type!=='stylesheet'&&!key.startsWith('/assets/'))a.name=key
  }
 }
 const result=await page.evaluate(map=>{
 const abs=s=>{try{const u=new URL(s,location.href).href;return map[u]||u}catch{return s}}
 const css=s=>s.replace(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g,(m,u)=>u.startsWith('#')?m:'url("'+abs(u)+'")')
 const links=[...document.links].filter(a=>a.origin===location.origin&&!a.search&&!a.hash&&!a.pathname.includes('.')).map(a=>a.href)
 const styles=[...document.querySelectorAll('style,link[rel=stylesheet]')].map(e=>e.tagName==='STYLE'?css(e.textContent):'@import url("'+abs(e.href)+'");')
 document.querySelectorAll('script,iframe,object,embed,base,noscript,style,link,meta,picture source').forEach(e=>e.remove())
 for(const e of document.querySelectorAll('*')){
 if(e.tagName==='IMG')e.src=abs(e.currentSrc||e.src)
 for(const a of [...e.attributes]){
 if(/^(on|action|formaction|srcset|nonce|integrity)/i.test(a.name)||/^\s*javascript:/i.test(a.value))e.removeAttribute(a.name)
 else if(a.name==='style')e.setAttribute('style',css(a.value))
 else if(['href','poster','src'].includes(a.name)&&!a.value.startsWith('#')&&!Object.values(map).includes(a.value))e.setAttribute(a.name,abs(a.value))
 }
 if(e.tagName==='VIDEO'||e.tagName==='AUDIO'){
 if(e.muted)e.setAttribute('muted','')
 if(e.src?.startsWith('blob:'))e.removeAttribute('src')
 }
 if(e.tagName==='INPUT')e.removeAttribute('value')
 }
 const tree=n=>{
 if(n.nodeType===3)return n.data
 if(n.nodeType!==1)return null
 const attrs=Object.fromEntries([...n.attributes].map(a=>[a.name,a.value]))
 if(attrs.style&&n.style)attrs.style=Object.fromEntries([...n.style].map(k=>[k.startsWith('--')?k:k.replace(/^-ms-/,'ms-').replace(/-([a-z])/g,(_,x)=>x.toUpperCase()),n.style.getPropertyValue(k)]))
 return {tag:n.localName,svg:n.namespaceURI.includes('svg'),attrs,children:[...n.childNodes].map(tree).filter(x=>x!==null)}
 }
 document.querySelectorAll('canvas').forEach((c,k)=>c.dataset.previewFrame=c.__frameId||0)
 const body=tree(document.body)
 const sceneOnly=!document.body.innerText.trim()&&!document.querySelector('body :is(canvas,img,video,svg,button,input,a[href])')&&
  window[Symbol.for('normie.canvasStats')]?.shadow().some(c=>c.w>=innerWidth*.7&&c.h>=innerHeight*.7)
 return {links,styles,title:document.title,body,sceneOnly,htmlClass:document.documentElement.className,lang:document.documentElement.lang,url:location.href}


 },Object.fromEntries([...assets].map(([k,v])=>[k,v.name])))
 result.styles.push(frames.join('\n'))
 if(result.sceneOnly){
  const message='Page '+(i+1)+' draws its content inside a web component. The React layout shows a still image.'+(bundle?' Open the interactive preview for animation.':'')
  if(bundle)bundle.warn(message)
  else (j.notes??=[]).push(message)
  for(const width of [390,1024,1440]){
   put('public/__capture/scene-'+(i+1)+'-'+width+'.png',files['reference/page-'+(i+1)+'-'+width+'.png'])
  }
 }
 pages.push(result)
 for(const link of result.links)if(queue.length<count&&!queue.includes(link)&&link!==result.url)queue.push(link)
 await page.close()
 j.status='Recording motion and hover states'
 const probe=await ctx.newPage()
 const prefix='reference/motion-'+(i+1)
 try{
  if(bundle)probe.on('response',r=>pending.push(bundle.observe(r,pageOrigin(probe,result.url)).catch(()=>{})))
  await probe.setViewportSize({width:1440,height:900})
  await probe.goto(queue[i],{waitUntil:'domcontentloaded',timeout:35000})
  await settle(probe)
  await probe.route('**/*',r=>r.request().isNavigationRequest()?r.abort():r.fallback())
  const track=await sample(probe,(label,img)=>put(prefix+'-'+label+'.png',img))
  if(bundle){
   j.status='Checking gallery resources'
   try{track.galleryChanges=await gallery(probe)}
   catch{bundle.warn('Could not verify every gallery selection on page '+(i+1))}
  }
  records[i]=track
  put(prefix+'.json',JSON.stringify(track,null,2))
  await Promise.allSettled(pending.slice())
 }catch(e){records[i]=null; (j.notes??=[]).push('Page '+(i+1)+' motion recording incomplete. '+e.message.split('\n')[0].slice(0,100))}
 finally{await probe.close()}
 }
 j.status='Writing components'
 for(const [url,a] of assets){
 if(a.type==='stylesheet')a.data=a.data.toString().replace(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g,(m,v)=>{try{const u=new URL(v,url).href;return v.startsWith('#')?m:'url("'+(assets.get(u)?.name||u)+'")'}catch{return m}})
 put('public'+a.name,a.data)
 }
 const json=JSON.stringify
 for(let i=0;i<pages.length;i++)await emit(pages[i],i,pages,put)
 put('ready.mjs',fs.readFileSync('ready.mjs'))
 put('compare.mjs',fs.readFileSync('compare.mjs'))
 put('next.config.mjs','export default {devIndicators:false,outputFileTracingRoot:process.cwd()}')
 put('pages/_app.jsx','import "../styles.css"\nexport default function App({ Component, pageProps }) {return <Component {...pageProps}/>}')
 put('styles.css','@import "tailwindcss/utilities" layer(utilities) source(none);')
 put('postcss.config.mjs','export default {plugins:{"@tailwindcss/postcss":{}}}')
 put('package.json',json({private:true,scripts:{dev:'next dev --webpack -H 127.0.0.1',check:'node compare.mjs',build:'next build --webpack',start:'next start -H 127.0.0.1'},devDependencies:{'playwright-core':'^1.66.0',pngjs:'^7'},dependencies:{next:'^16',react:'^19','react-dom':'^19',tailwindcss:'^4','@tailwindcss/postcss':'^4',postcss:'^8'}},null,2))
 put('TOUR.md','# Captured pages\n'+pages.map((p,i)=>'- '+p.url+' → pages/'+(i?'page-'+(i+1):'index')+'.jsx · '+p.sections.length+' sections').join('\n')+'\n\nRun npm install then npm run dev. Edit JSX in components. With the preview running on port 3000 run npm run check in another terminal using Microsoft Edge. See comparison.json and reference/diff-*.png. The check fails above 1% differing pixels with a per-channel tolerance of 12 or on browser exceptions. Original CSS and loaded assets are in public. Compare with reference screenshots. Some resources remain remote. Scripts and backend behavior are omitted. Review markup and permissions before publishing.')
 put('CLAUDE.md','Read TOUR.md. Rebuild interactions as React components. Compare at 390, 1024 and 1440 pixels.')
 if(bundle){
  const report=bundle.write(assets,put)
  for(let i=0;i<pages.length;i++){
   const base=i?'page-'+(i+1):'index'
   files['pages/snapshot'+(i?'-'+(i+1):'')+'.jsx']=files['pages/'+base+'.jsx']
   delete files['pages/'+base+'.jsx']
  }
  j.mediaOrigins=report.mediaOrigins;j.assets=report.files.length;j.issues=report.issues
  if(j.mediaOrigins.length){
   const pkg=JSON.parse(Buffer.from(files['package.json']).toString())
   pkg.scripts['dev:media']=pkg.scripts.dev;pkg.scripts['start:media']=pkg.scripts.start
   put('package.json',json(pkg,null,2))
  }
 }
 j.status='Verifying production build'
 const {verify}=await import('./quality.mjs')
 const quality=await verify({j,files,browser,ctx,pages,records,put,observed,sourceFailures,interactive})
 j.quality=quality.summary
 put('quality.json',JSON.stringify(quality,null,2))
 put('TOUR.md',Buffer.from(files['TOUR.md']).toString()+'\n\n## Export verification\n\nSee quality.json for build results, errors, repairs and per-frame comparisons. reference/ holds original screenshots and motion measurements. quality/ holds local screenshots and visual differences. Red marks pixels where any RGB channel differs by more than 16. Timing, video and WebGL frames vary. This checks sampled states only. Live third-party services are excluded from local verification.\n')
 await browser.close()
 j.status='Packing ZIP'
 const name=new URL(url).hostname.replace(/[^a-z0-9-]/gi,'-')+'-'+Date.now()+'.zip'
 const out=path.resolve('work/history',name+'.frames')
 fs.mkdirSync(out,{recursive:true})
 for(const [k,data] of Object.entries(files))if(/^(reference|quality)\/[\w-]+\.png$/.test(k))fs.writeFileSync(path.join(out,k.replace('/','-')),data)
 const temp='work/history/'+name+'.partial'
 fs.writeFileSync(temp,zipSync(files,{level:2}))
 fs.renameSync(temp,'downloads/'+name)
 j.pages=pages.length;j.components=pages.reduce((n,x)=>n+x.sections.length,0);j.duration=Date.now()-j.started
 j.assets??=assets.size;j.file=name;j.status='Ready'
 try{fs.writeFileSync('work/history/'+name+'.json',JSON.stringify(j))}catch{}
 }finally{if(browser.isConnected())await browser.close()}
}
const studio=createStudio({origin,directory:path.resolve('work',port===4177?'studio':'studio-qa')})
http.createServer(async(req,res)=>{
 const send=(v,t='application/json',code=200)=>{res.writeHead(code,{'Content-Type':t,'Cache-Control':'no-store'});res.end(t==='application/json'?JSON.stringify(v):v)}
 try{
 if(req.headers.host!=='127.0.0.1:'+port)return send({},undefined,403)
 res.setHeader('Cross-Origin-Resource-Policy','same-origin')
 res.setHeader('X-Content-Type-Options','nosniff')
 if(['same-site','cross-site'].includes(req.headers['sec-fetch-site']) && req.headers['sec-fetch-dest']!=='document')return send({},undefined,403)
 const u=new URL(req.url,origin),p=u.pathname
 if(p==='/studio'||p.startsWith('/studio/')||p.startsWith('/p/'))return await studio(req,res)
 if(publicAsset(p,site,send))return
 if(!homePage(u))res.setHeader('X-Robots-Tag','noindex, nofollow, noarchive')
 if(p==='/local/preview')return await previewAPI(req,u,origin,file=>path.join(rootFor(file),'downloads',file),send)
 if(req.method==='POST'&&p==='/local/build'&&req.headers.origin===origin&&req.headers['x-local']==='1'){
 const url=new URL(u.searchParams.get('url'))
 if(!/^https?:$/.test(url.protocol)||url.port||url.username||url.password)throw Error()
 const id=randomUUID(),j={id,status:'Opening browser',host:url.hostname,started:Date.now(),mode:u.searchParams.get('mode')==='interactive'?'interactive':'static'}
 jobs.set(id,j)
 captureQueue(()=>build(j,url.href,Math.min(5,Number(u.searchParams.get('pages'))||1),j.mode==='interactive'),
   position=>{j.status='Queued · '+position})
   .catch(e=>j.error=e.message.slice(0,300))
   .finally(()=>setTimeout(()=>jobs.delete(id),3600000).unref())
 return send(j)
 }
 if(p==='/local/status')return send(jobs.get(u.searchParams.get('id'))||{error:'Job expired'})
 if(p==='/local/history')return send(history())
 if(p==='/local/current')return send([...jobs.values()].find(j=>!j.error&&!j.file)||{})
 if(['/','/start','/livery-build/start','/dashboard','/result'].includes(p)&&fs.existsSync('builder.html')){
 res.setHeader('Content-Security-Policy',"default-src 'self';frame-src http://127.0.0.1:*;style-src 'self' 'unsafe-inline';object-src 'none';base-uri 'none';frame-ancestors 'none'")
 return send(renderShell(u,site),'text/html; charset=utf-8')
 }
 if(p==='/intro.js')return send(fs.readFileSync('intro.js'),'text/javascript; charset=utf-8')
 if(p==='/sans.woff2')return send(fs.readFileSync('node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2'),'font/woff2')
 if(['/builder.js','/builder.css','/preview.css','/preview.js'].includes(p))return send(fs.readFileSync('.'+p),p.endsWith('.js')?'text/javascript':'text/css')
 if(p==='/local/frame'){
  const file=u.searchParams.get('file'),image=u.searchParams.get('image')
  if(!/^[\w.-]+\.zip$/.test(file)||!/^(?:reference|quality)-[\w-]+\.png$/.test(image))return send({},undefined,404)
  return send(fs.readFileSync(path.join(rootFor(file),'work/history',file+'.frames',image)),'image/png')
 }
 if(p==='/local/files')return send(history().map(entry=>entry.file))
 if(/^\/downloads\/[\w.-]+\.zip$/.test(p)){res.setHeader('Content-Disposition','attachment; filename="'+path.basename(p)+'"');return send(fs.readFileSync(path.join(rootFor(path.basename(p)),'downloads',path.basename(p))),'application/zip')}
 send({},undefined,404)
 }catch{send({error:'Invalid address or missing file'},undefined,400)}
}).listen(port,'127.0.0.1',()=>console.log(origin))
