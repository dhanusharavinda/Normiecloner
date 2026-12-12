import {sample,settle,state,tagCanvas,difference} from './motion.mjs'
export async function measure({j,files,browser,pages,records,put,interactive},base){
 const errors=new Set(),missing=new Set(),external=new Set(),warnings=new Set(),frames=[],motion=[],checked=[]
 const clean=s=>s.replace(/https?:\/\/\S+/g,'[url]').slice(0,180)
 const capture=(name,bytes,stats,live,group)=>{
  if(!files['reference/'+name+'.png'])return
  const {similarity,diff}=difference(files['reference/'+name+'.png'],bytes)
  put('quality/'+name+'.png',bytes)
  if(diff)put('quality/'+name+'-diff.png',diff)
  const delta=live?.height?Math.round((stats.height/live.height-1)*100):null
  frames.push({name,similarity,group,height:stats.height,delta,y:stats.y,canvas:stats.canvases.length})
  if(stats.blank)warnings.add('No visible content detected at '+name)
  if(stats.broken.length)warnings.add('Broken images at '+name)
  if(Math.abs(delta)>8)warnings.add('Page height differs at '+name)
  if(live?.canvases?.length&&!stats.canvases.length)warnings.add('Canvas absent at '+name)
  if(Array.isArray(live?.video)&&live.video.some(v=>v.playing)&&!stats.video.some(v=>v.playing))warnings.add('Video playback differs at '+name)
 }
 const open=async(i,width,task)=>{
  const c=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block',acceptDownloads:false})
  try{
   await c.addInitScript(tagCanvas)
   await c.routeWebSocket('**/*',w=>w.close())
   await c.route('**/*',r=>{
    const req=r.request(),u=new URL(req.url())
    if(u.origin===base&&req.method()==='GET')return r.continue()
    if(u.hostname)external.add(u.hostname)
    return r.abort()
   })
   const page=await c.newPage()
   page.on('pageerror',e=>errors.add(clean(e.message)))
   page.on('response',r=>{
    const u=new URL(r.url())
    if(r.status()>=400&&u.origin===base)missing.add(u.pathname)
   })
   page.on('requestfailed',r=>{const u=new URL(r.url());if(u.origin===base&&!/ABORTED/.test(r.failure()?.errorText||''))missing.add(u.pathname)})
   page.on('console',m=>{if(m.type()==='error'&&/Content Security Policy/i.test(m.text()))for(const h of m.text().matchAll(/https?:\/\/([a-z0-9.-]+)/gi))if(h[1]!=='127.0.0.1')external.add(h[1])})
   const route=i?'/page-'+(i+1):'/'
   const res=await page.goto(base+route,{waitUntil:'domcontentloaded',timeout:22000})
   if(!res?.ok())throw Error('HTTP '+res?.status()+' on '+route)
   await task(page)
  }catch(e){errors.add('Page '+(i+1)+' at '+width+'px. '+clean(e.message.split('\n')[0]))}
  finally{await c.close()}
 }
 for(let i=0;i<pages.length;i++){
  j.status='Comparing layouts · page '+(i+1)+' of '+pages.length
  const group=i+1
  if(interactive){
   const route='/snapshot'+(i?'-'+group:'')
   const res=await fetch(base+route,{signal:AbortSignal.timeout(8000),redirect:'manual'})
   checked.push({route,status:res.status})
   if(!res.ok)errors.add('Snapshot returned '+res.status)
   await res.body?.cancel()
  }
  const layout=width=>open(i,width,async page=>{
   await page.evaluate(()=>document.querySelectorAll('img').forEach(x=>x.loading='eager'))
   if((await settle(page)).loading)warnings.add('Loading screen still visible on '+'page '+group+' at '+page.viewportSize().width+' px')
   const name='page-'+group+'-'+width,row=files['reference/state-'+group+'-'+width+'.json']
   const bytes=await page.screenshot({animations:'disabled',timeout:9000})
   capture(name,bytes,await state(page),row?JSON.parse(Buffer.from(row).toString()):null,group)
  })
  await layout(390)
  await layout(1024)
  await layout(1440)
  const original=records[i]
  if(!original){warnings.add('Motion recording missing for page '+group);continue}
  j.status='Checking motion · page '+group+' of '+pages.length
  await open(i,1440,async page=>{
   if((await settle(page)).loading)warnings.add('Loading screen still visible on '+'page '+group+' at '+page.viewportSize().width+' px')
   const local=await sample(page,(label,bytes,stats)=>capture('motion-'+group+'-'+label,bytes,stats,original.steps.find(s=>s.label===label),group),original)
   put('quality/motion-'+group+'.json',JSON.stringify(local,null,2))
   if(original.enter&&!local.enter)warnings.add('Entrance control missing on page '+group)
   const matching=original.steps.map(a=>{
    const b=local.steps.find(x=>x.label===a.label)
    if(!b)return {label:a.label,missing:true}
    if(Math.abs(a.y-b.y)>Math.max(60,a.height*.005))warnings.add('Scroll movement differs on page '+group)
    const index=new Map(b.nodes.map(n=>[n.id+'@'+n.i,n]))
    let matched=0,changed=0
    for(const x of a.nodes){
     const y=index.get(x.id+'@'+x.i)
     if(!y)continue
     matched++
     if(Math.abs(x.x-y.x)>10||Math.abs(x.y-y.y)>10||Math.abs(+x.opacity- +y.opacity)>.1||x.transform!==y.transform||x.clip!==y.clip||x.color!==y.color||x.background!==y.background)changed++
    }
    return {label:a.label,originalY:a.y,localY:b.y,matched,changed,originalCanvas:a.canvases,localCanvas:b.canvases}
   })
   motion.push({page:group,actions:local.actions.map(v=>v.name),matching,canvas:original.steps.some(s=>s.canvases.length),webgl:original.steps.some(s=>s.canvases.some(x=>/webgl/.test(x.kind)))})
  })
 }
 return {frames,motion,checked,errors:[...errors].slice(0,24),missing:[...missing].slice(0,80),external:[...external].slice(0,32),warnings:[...warnings].slice(0,40)}
}
