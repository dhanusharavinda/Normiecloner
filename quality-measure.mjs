import {sample,settle,state,tagCanvas,difference} from './motion.mjs'

// Browser diagnostics can include signed URLs, code and private text. Keep only the failure category.
function runtimeIssue(message){
 const text=message.slice(0,2000)
 if(/Content Security Policy/i.test(text)){
  if(/report[- ]only/i.test(text))return
  if(/worker-src/i.test(text))return 'The security policy blocked a worker.'
  if(/script-src|loading the script|execute (?:inline )?script/i.test(text))return 'The security policy blocked a script.'
 }
 if(/failed to (?:load module script|fetch dynamically imported module|resolve module specifier)|importing a module script failed|ChunkLoadError/i.test(text))return 'A JavaScript module failed to load.'
 if(/error creating WebGL context|failed to create (?:a )?WebGL|WebGL(?:Renderer)?: (?:context lost|shader error)|WebGL is not supported/i.test(text))return 'WebGL failed to initialize or lost its context.'
 if(/WebAssembly\.(?:instantiate|compile)|WebAssembly (?:compile|link|runtime) error/i.test(text))return 'A WebAssembly module failed.'
}

export async function measure({j,files,browser,pages,records,put,interactive,hosted},base){
 const errors=new Set(),missing=new Set(),external=new Set(),warnings=new Set(),frames=[],motion=[],checked=[]
 const diagnostics=pages.map(()=>({issues:new Set(),samples:0,blank:0,impaired:false}))
 const localHost=new URL(base).hostname
 const rememberHost=name=>{
  if(name&&name.length<=253&&external.size<32&&name!==localHost)external.add(name)
 }
 const failedPath=(url,req,i)=>{
  if(url.origin!==base)return
  if(missing.size<80&&url.pathname.length<=1024)missing.add(url.pathname)
  if(req.resourceType()==='script')diagnostics[i].issues.add('A local script failed to load.')
 }
 const capture=(name,bytes,stats,live,group)=>{
  if(!files['reference/'+name+'.png'])return
  const {similarity,diff}=difference(files['reference/'+name+'.png'],bytes)
  put('quality/'+name+'.png',bytes)
  if(diff)put('quality/'+name+'-diff.png',diff)
  const delta=live?.height?Math.round((stats.height/live.height-1)*100):null
  frames.push({name,similarity,group,height:stats.height,delta,y:stats.y,canvas:stats.canvases.length})
  const report=diagnostics[group-1]
  report.samples++
  if(stats.blank&&!stats.canvases.length){
   report.blank++
   warnings.add('No visible content detected at '+name)
  }
  if(stats.broken.length)warnings.add('Broken images at '+name)
  if(Math.abs(delta)>8)warnings.add('Page height differs at '+name)
  if(live?.canvases?.length&&!stats.canvases.length){
   report.impaired=true
   warnings.add('Canvas absent at '+name)
  }else if(interactive&&live?.canvases?.some(canvas=>/webgl/.test(canvas.kind))&&!stats.canvases.some(canvas=>/webgl/.test(canvas.kind))){
   report.impaired=true
   warnings.add('WebGL context absent at '+name)
  }
  if(Array.isArray(live?.video)&&live.video.some(v=>v.playing)&&!stats.video.some(v=>v.playing))warnings.add('Video playback differs at '+name)
 }
 const open=async(i,width,task)=>{
  const c=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block',acceptDownloads:false})
  try{
   await c.addInitScript(tagCanvas)
   await c.routeWebSocket('**/*',w=>w.close())
   await c.route('**/*',async r=>{
    const req=r.request(),u=new URL(req.url())
    if(u.origin===base&&req.method()==='GET'){
     if(!hosted)return r.continue()
     let response
     try{
      response=await r.fetch({maxRedirects:0,timeout:10000})
      return await r.fulfill({response})
     }catch{return r.abort().catch(()=>{})}
     finally{await response?.dispose().catch(()=>{})}
    }
    rememberHost(u.hostname)
    if(req.resourceType()==='script')diagnostics[i].issues.add('An external script was blocked during offline playback.')
    return r.abort()
   })
   const page=await c.newPage()
   page.on('pageerror',e=>{
    const type=/^(?:Type|Reference|Syntax|Range|Eval|URI)Error$/.test(e.name)?e.name:'JavaScript error'
    const issue=runtimeIssue(e.message)||'Uncaught '+type+'.'
    errors.add('Page '+(i+1)+'. '+issue)
   })
   page.on('response',r=>{
    if(r.status()>=400)failedPath(new URL(r.url()),r.request(),i)
   })
   page.on('requestfailed',r=>{
    if(!/ABORTED/.test(r.failure()?.errorText||''))failedPath(new URL(r.url()),r,i)
   })
   page.on('console',m=>{
    if(m.type()!=='error')return
    const text=m.text().slice(0,2000)
    const issue=runtimeIssue(text)
    if(issue)diagnostics[i].issues.add(issue)
    if(!/Content Security Policy/i.test(text))return
    for(const [url] of text.matchAll(/https?:\/\/[^'"\s]+/gi)){
     if(URL.canParse(url))rememberHost(new URL(url).hostname)
    }
   })
   const route=i?'/page-'+(i+1):'/'
   const res=await page.goto(base+route,{waitUntil:'domcontentloaded',timeout:22000})
   if(!res?.ok()){
    errors.add('Page '+(i+1)+' at '+width+'px. '+(res?'HTTP '+res.status():'No playback response.'))
    return
   }
   await task(page)
  }catch(e){
   const reason=e.name==='TimeoutError'?'Playback timed out.':runtimeIssue(e.message)||'Could not verify playback.'
   errors.add('Page '+(i+1)+' at '+width+'px. '+reason)
  }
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
  const checkReady=async page=>{
   if((await settle(page)).loading){
    diagnostics[i].impaired=true
    warnings.add('Loading screen still visible on page '+group+' at '+page.viewportSize().width+' px')
   }
  }
  const layout=width=>open(i,width,async page=>{
   await page.evaluate(()=>document.querySelectorAll('img').forEach(x=>x.loading='eager'))
   await checkReady(page)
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
   await checkReady(page)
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
 // External analytics are often blocked on healthy pages. Promote console signals only alongside a playback failure.
 const playback=[]
 for(const [index,{samples,blank,impaired,issues}] of diagnostics.entries()){
  const group=index+1
  if(samples&&samples===blank){
   playback.push('Page '+group+' playback appeared blank in every sampled view.')
  }
  if(blank||impaired){
   for(const issue of issues)errors.add('Page '+group+'. '+issue)
  }
 }
 return {frames,motion,checked,errors:[...playback,...errors].slice(0,24),missing:[...missing],external:[...external],warnings:[...warnings].slice(0,40)}
}
