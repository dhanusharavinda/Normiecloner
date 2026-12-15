import {pageData} from './page-data.mjs'
import {remoteFiles,sceneAsset} from './remote-files.mjs'
import {repairStiffScroll} from './scroll-compat.mjs'
import {assetDirectories,embeddedURLs,galleryImages,linkBundles,linkPage} from './playback-assets.mjs'
import {createHash} from 'node:crypto'
export function localPath(raw,origin){
 const u=new URL(raw)
 let p
 // Decode filenames once for disk. Keep encoded separators and reserved characters out.
 if(/%(?:2f|5c|25|2e)/i.test(u.pathname))return null
 try{p=decodeURIComponent(u.pathname)}catch{return null}
 if(u.origin!==origin||u.username||u.password||p.length>205)return null
 if(!/^\/(?:[\p{L}\p{N}_@-][\p{L}\p{M}\p{N}\p{Pd}_@.,+~ ]*\/)*[\p{L}\p{N}_@-][\p{L}\p{M}\p{N}\p{Pd}_@.,+~ ()]*\.[a-z0-9]+$/iu.test(p))return null
 if(!sceneAsset.test(p)&&!/\.(m?js|json|css|webmanifest|webp|avif|png|jpe?g|gif|ico|svg|woff2?|ttf|otf|mp4|mp3|ogg|webm|wav|vtt)$/i.test(p))return null
 if(p.split('/').some(part=>part.endsWith('.')||part.endsWith(' '))||/^\/(_next|__capture|api)\//i.test(p)||/\/(con|nul|prn|aux|lpt\d|com\d)([.\/]|$)/i.test(p))return null
 return p
}
// Never write into Next's internal namespace. Rewrites expose just the exact files we captured.
const isolated='/__source'
export function reservedPath(raw,origin){
 const u=new URL(raw)
 if(u.origin!==origin||u.username||u.password)return null
 const p=u.pathname
 const scene=/^\/_next\/static\/(?:[\w.-]+\/)*[\w.~-]+$/i.test(p)&&sceneAsset.test(p)
 if(!scene&&!/^\/(?:_next\/static\/(?:[\w.-]+\/)*[\w.~-]+\.(?:m?js|css|woff2?|ttf|otf|avif|webp|png|svg|jpe?g|gif|ico|mp4|webm|mp3|ogg|wav)|api\/media\/(?:[\w.-]+\/)*[\w.~-]+\.(?:avif|webp|png|svg|jpe?g|gif|mp4|webm|mp3|ogg|wav))$/i.test(p))return null
 return localPath(origin+isolated+p,origin)
}
function storedPath(raw,origin){
 return reservedPath(raw,origin)||localPath(raw,origin)
}
function validReservedType(key,mime){
 if(!key.startsWith(isolated+'/'))return true
 if(/\.m?js$/i.test(key))return /^(?:text|application)\/(?:javascript|ecmascript|x-javascript)\b/i.test(mime)
 if(/\.css$/i.test(key))return /^text\/css\b/i.test(mime)
 if(/\.(woff2?|ttf|otf)$/i.test(key))return /^(font\/|application\/(?:font-|octet-stream))/i.test(mime)
 if(/\.wasm$/i.test(key))return /^application\/wasm\b/i.test(mime)
 if(sceneAsset.test(key))return /^(?:application\/(?:octet-stream|json|x-glsl|x-shader)|model\/[\w.+-]+|image\/(?:ktx2?|vnd.radiance)|text\/(?:plain|x-glsl|x-shader))(?:\s*;|$)/i.test(mime)
 return /^(?:video|audio|image)\/(?!svg)/i.test(mime)||(/\.svg$/i.test(key)&&/^image\/svg\+xml/i.test(mime))
}

const supplementalFile = /\.(?:ico|png|svg|webp|avif|jpe?g|gif|m?js|css|woff2?)$/i

// Resolve modules against their importer, fetch() against the document, and
// glTF textures and buffers against the scene file. Never execute lazy code.
function dependencies(path, data, pageURL, target) {
 const origin = new URL(pageURL).origin
 const source = path.startsWith(isolated + '/') ? path.slice(isolated.length) : path
 const add = (value, base = origin + source) => {
  if (typeof value !== 'string' || value.length > 512 || target.size >= 500) return
  try {
   const url = new URL(value, base)
   if (url.origin !== origin || url.username || url.password) return
   if (!sceneAsset.test(url.pathname) && !supplementalFile.test(url.pathname)) return
   url.hash = ''
   target.add(url.href)
  } catch {}
 }
 if (/\.gltf$/i.test(path)) {
  try {
   const scene = JSON.parse(data.toString('utf8'))
   for (const list of [scene.buffers, scene.images]) {
    if (Array.isArray(list)) for (const item of list.slice(0, 100)) add(item?.uri)
   }
  } catch {}
  return
 }
 const code = data.toString('utf8')
 embeddedURLs(code, null, !/\.css$/i.test(path), value => add(value))
 if (/\.css$/i.test(path)) return
 if (path.startsWith(isolated + '/_next/static/')) {
  for (const match of code.matchAll(/["'](?:\/_next\/)?(static\/chunks\/[\w.~/-]{1,204}\.(?:js|css))["']/g)) {
   add('/_next/' + match[1])
  }
 }
 for (const match of code.matchAll(/\b(?:import\s*(?:\(\s*)?|from\s*)["'](\.{0,2}\/[^"'\s\\]{1,510}\.m?js(?:\?[^"'\s\\]{1,100})?)["']/gi)) {
  add(match[1])
 }
 for (const match of code.matchAll(/\bnew\s+URL\s*\(\s*["']([^"'\\]{1,512})["']\s*,\s*import\.meta\.url\s*\)/g)) {
  add(match[1])
 }
 for (const match of code.matchAll(/\bfetch\s*\(\s*["']([^"'\\]{1,512})["']\s*\)/g)) {
  if (sceneAsset.test(match[1].split(/[?#]/)[0])) add(match[1],pageURL)
 }
}

// Keep both concurrency and bytes bounded even for chunked responses. The
// response observer saves successful requests just like ordinary page loads.
async function fetchSupplemental(urls) {
 const signal = AbortSignal.timeout(4500)
 let offset = 0
 let remaining = 32000000
 async function worker() {
  while (offset < urls.length && remaining > 0 && !signal.aborted) {
   const url = urls[offset++]
   try {
    const response = await fetch(url, {credentials:'omit', redirect:'error', cache:'no-store', signal})
    if (!response.body) continue
    const reader = response.body.getReader()
    const limit = Math.min(8000000, remaining)
    if (!response.ok || Number(response.headers.get('content-length')) > limit) {
     await reader.cancel()
     continue
    }
    let bytes = 0
    while (true) {
     const {done, value} = await reader.read()
     if (done) break
     bytes += value.byteLength
     remaining -= value.byteLength
     if (bytes > limit || remaining <= 0) {
      await reader.cancel()
      break
     }
    }
   } catch {}
  }
 }
 await Promise.all(Array.from({length:Math.min(urls.length,4)},worker))
}

// Elementor's chunk loader and Lottie widgets read JSON, not script src
// attributes. Only rewrite the two known plugin asset bases and captured
// upload files. Leave REST, forms, navigation and other settings alone.
function elementorFiles(html,origin,entries){
 if(!html.includes('elementorFrontendConfig'))return html
 const escaped=value=>value.replaceAll('/','\\/')
 for(const plugin of ['elementor','elementor-pro']){
  const dir='/wp-content/plugins/'+plugin+'/assets/'
  if(![...entries.keys()].some(path=>path.startsWith(dir)))continue
  for(const encode of [escaped,value=>value]){
   html=html.replaceAll('"assets":"'+encode(origin+dir)+'"','"assets":"'+encode(dir)+'"')
  }
 }
 return html.replace(/(&quot;url&quot;:&quot;)([^&\s]{1,2048})(?=&quot;)/g,(full,prefix,value)=>{
  const raw=value.replaceAll('\\/','/')
  if(!raw.startsWith(origin+'/wp-content/uploads/'))return full
  const path=raw.slice(origin.length)
  if(!/\.json$/i.test(path)||!entries.has(path))return full
  return prefix+(raw===value?path:escaped(path))
 })
}

export function archive(){
 const aliases=new Map(),components=pageData()
 const remote=remoteFiles(localPath)
 const entries=new Map(),docs=[],issues=new Set(),seen=new Set(),loading=new Map()
 let total=0;const empty=new Map()
 const add=(key,data)=>{
  if(!key||!data.length)return
  empty.delete(key)
  if(entries.has(key)){
   if(!entries.get(key).equals(data))issues.add('Multiple responses for '+key)
   return
  }
  if(total+data.length>200000000||entries.size>=2500){issues.add('Archive limit reached');return}
  entries.set(key,data);total+=data.length
 }
 async function observe(response,origin){
  if(response.status()!==200||response.request().method()!=='GET'||response.request().headers?.().authorization)return
  if(new URL(response.url()).origin!==origin)return remote.observe(response,origin)
  if(/^text\/x-component\b/i.test(response.headers()['content-type']||''))return components.observe(response,origin)
  const alias=reservedPath(response.url(),origin)
  const key=alias||localPath(response.url(),origin)
  if(alias&&!validReservedType(alias,response.headers()['content-type']||''))return
  if(!alias&&key?.startsWith(isolated+'/'))return
  if(!key||seen.has(response.url())||Number(response.headers()['content-length'])>40000000)return
  if(!['script','fetch','xhr','other','manifest','image','stylesheet','font','media'].includes(response.request().resourceType()))return
  if(/text\/html/.test(response.headers()['content-type']))return
  if(loading.has(response.url()))return
  try{
   const body=response.body()
   loading.set(response.url(),body)
   const data=await body
   if(!data.length){if(!entries.has(key))empty.set(key,response.url());return}
   if(data.length>40000000)return
   seen.add(response.url())
   add(key,data)
   if(alias&&entries.has(key))aliases.set(new URL(response.url()).pathname,alias)
  }catch{}finally{loading.delete(response.url())}
 }
 async function record(res,i){
  const bytes=await res.body()
  const u=new URL(res.url())
  if(bytes.length>12000000)throw Error('HTML exceeds playback limit')
  docs[i]={origin:u.origin,path:u.pathname,bytes}
 }
 function write(assets,put){
  for(const [u,a] of assets)for(const d of docs)if(a.type!=='stylesheet'){
   const key=localPath(u,d.origin)
   if(key&&!key.startsWith(isolated+'/'))add(key,a.data)
  }
  for(const key of empty.keys())if(!entries.has(key))issues.add('Could not save '+key)
  const styles=new Map()
  const localized=remote.install(docs,add,issues,styles)
  const pageRecords=components.install(docs,add,styles)
  const narrowIntro=docs[0]&&repairStiffScroll(docs[0].origin+docs[0].path,entries.get('/js/vars.js'),entries.get('/js/main-stiff.js'))
  if(narrowIntro)entries.set('/js/vars.js',narrowIntro)
  const hashes=linkBundles(entries,aliases,docs)
  const dirs=assetDirectories(entries.keys())
  for(const d of docs){
   const raw=d.bytes.toString('utf8')
   const html=elementorFiles(raw,d.origin,entries)
   const linked=linkPage(html,d.origin+d.path,path=>entries.has(path)||aliases.has(path),hashes,dirs)
   if(linked.html!==raw&&!raw.includes('\uFFFD'))d.bytes=Buffer.from(linked.html)
  }
  const decoder=[...entries.keys()].some(k=>k.endsWith('/basis_transcoder.wasm'))
  if(decoder){
   put('public/__capture/worker-init.js',"(() => {\n const Native = window.Worker\n if(!Native)return\n const DecoderCode=new WeakSet()\n const BaseBlob=window.Blob\n window.Blob=class extends BaseBlob{\n  constructor(parts,opts){super(parts,opts);if(Array.isArray(parts)&&parts.some(p=>typeof p===\"string\"&&p.includes(\"createNamedFunction\")&&/basis/i.test(p)))DecoderCode.add(this)}\n }\n const blobs=new Set()\n const create=URL.createObjectURL.bind(URL)\n const revoke=URL.revokeObjectURL.bind(URL)\n URL.createObjectURL=function(object){\n  const url=create(object)\n  if(DecoderCode.has(object))blobs.add(url)\n  return url\n }\n URL.revokeObjectURL=function(url){blobs.delete(url);return revoke(url)}\n window.Worker=class extends Native{\n  constructor(url,options){\n   const local=blobs.has(String(url))&&options?.type!=='module'\n   super(local?'/__capture/classic-worker.js#'+encodeURIComponent(url):url,options)\n  }\n }\n})()\r\n")
   put('public/__capture/classic-worker.js',"const src=decodeURIComponent(self.location.hash.slice(1))\nif(!src.startsWith('blob:'+self.location.origin+'/'))throw Error('Expected a local worker')\nimportScripts(src)\r\n")
  }
  const routes=[]
  for(const [index,d] of docs.entries()){
   const route=index?'/page-'+(index+1):'/'
   const file='/__capture/page-'+(index+1)+'.html'
   const head=d.bytes.toString('utf8')
   const preload=(pageRecords.length?'<script src="/__capture/page-data.js"></script>':'')+(decoder?'<script src="/__capture/worker-init.js"></script>':'')+[...entries.keys()].filter(p=>/\.woff2?$/i.test(p)&&!head.includes('href="'+p+'"')).slice(0,4).map(p=>'<link rel="preload" as="font" crossorigin href="'+p+'">').join('')
   const markup=preload&&!head.includes('\uFFFD')?head.replace(/<head(?:\s[^>]*)?>/i,m=>m+preload):d.bytes
   put('public'+file,markup)
   routes.push({source:route,destination:file})
   if(d.path!==route&&/^\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i.test(d.path)&&!/^\/(api|_next|__capture|snapshot|page-\d+)(\/|$)/.test(d.path)&&!routes.some(r=>r.source===d.path))routes.push({source:d.path,destination:file})
  }
  for(const [key,bytes] of entries){
   if(/\.css$/i.test(key)){
    const css=bytes.toString('utf8').replace(/@import\s*(?:url\(\s*)?["'](https?:\/\/[^"']+)["']\s*\)?[^;]*;/gi,(m,url)=>{
     const parsed=new URL(url)
     if(docs.some(d=>d.origin===parsed.origin)&&entries.has(parsed.pathname))return '@import url("'+parsed.pathname+'");'
     issues.add('Skipped remote stylesheet: '+parsed.hostname)
     return ''
    })
    entries.set(key,Buffer.from(css))
   }
   put('public'+key,entries.get(key))
  }
  const mediaHosts=new Set()
  for(const doc of docs){
   const html=doc.bytes.toString('utf8')
   for(const match of html.matchAll(/<(?:img|video|source|audio)\b[^>]*?\b(?:src|poster)=["'](https:\/\/[^"']+)/gi)){
    try{
     const u=new URL(match[1])
     if(u.origin!==doc.origin&&!u.port&&!u.username&&!u.password&&/^[a-z0-9.-]+\.[a-z]{2,}$/.test(u.hostname)&&!/\.(local|internal|localhost)$/.test(u.hostname))mediaHosts.add(u.origin)
    }catch{}
   }
  }
  const policy="default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; media-src 'self' blob: data:; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'self'; frame-ancestors 'none'"
  put('next.config.mjs',[
   'const routes = '+JSON.stringify(routes,null,2),
   'const assetRoutes = '+JSON.stringify([...aliases].map(([source,destination])=>({source,destination}))),
   'const mediaOrigins = '+JSON.stringify([...mediaHosts]),
   'const allowMedia = ["dev:media","start:media"].includes(process.env.npm_lifecycle_event)',
   'const offlinePolicy = '+JSON.stringify(policy),
   'const policy = allowMedia ? offlinePolicy.replace(/(img-src|media-src) /g, key=>key+mediaOrigins.join(" ")+" ") : offlinePolicy',
   'const decoder = '+JSON.stringify(decoder),
   'const workerPolicy = '+JSON.stringify("default-src 'none'; script-src 'self' blob: 'unsafe-eval'; connect-src 'self' blob:; worker-src 'none'"),
   'export default {devIndicators:false,outputFileTracingRoot:process.cwd(),',
   ' async rewrites(){return {beforeFiles:[...routes,...assetRoutes]}},',
   ' async headers(){const result=[...routes.map(r=>r.source),...new Set(routes.map(r=>r.destination))].map(source=>({source,headers:[{key:"Content-Security-Policy",value:policy},{key:"Referrer-Policy",value:"no-referrer"}]}));if(decoder)result.push({source:"/__capture/classic-worker.js",headers:[{key:"Content-Security-Policy",value:workerPolicy}]});return result}',
   '}'
  ].join('\n'))
  const hosts=new Set()
  for(const d of docs){
   for(const m of d.bytes.toString().matchAll(/<(?:script|iframe|img|video|source)\b[^>]*?\bsrc=["'](https?:\/\/[^"']+)/gi)){
    try{const u=new URL(m[1]);if(u.origin!==d.origin)hosts.add(u.hostname)}catch{}
   }
  }
  for(const h of hosts)issues.add('External resource blocked: '+h)
  const manifest={pageRecords,assetRoutes:Object.fromEntries(aliases),linkedAssets:true,localized,mediaOrigins:[...mediaHosts],mode:'interactive',routes,issues:[...issues],files:[...entries].map(([file,bytes])=>({file,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}))}
  put('capture.json',JSON.stringify(manifest,null,2))
  put('TOUR.md','# Interactive capture\n\nRun npm install, then npm run dev. Visit http://127.0.0.1:3000/. Use npm run build then npm start for production preview.\n\n'+docs.map((p,i)=>'- '+p.origin+p.path+' → '+(i?'/page-'+(i+1):'/')+' · React snapshot at /snapshot'+(i?'-'+(i+1):'')).join('\n')+'\n\nThe main routes serve captured HTML and same-origin browser files from public. These are compiled assets. Their scripts execute in the browser. Only open trusted captures in an isolated profile. External APIs, forms, embedded frames, service workers, and unobserved assets may not work. '+(mediaHosts.size?'For trusted captures only, npm run dev:media or npm run start:media permits images and video over the internet from '+[...mediaHosts].join(', ')+'. This shares your IP address with those hosts.':'')+' See capture.json for the recorded resources. Use only where authorized.\n\nEdit JSX in components and pages/snapshot*.jsx to change the separate React version. These edits do not change interactive playback. npm run check compares initial viewports with the reference captures. Set PREVIEW_URL if needed. An exit status of 1 means a review is needed. Read comparison.json for layout, blocked services, browser errors and pixel differences. Animations can change frame by frame.')
  return manifest
 }
 async function supplement(page){
  const pageURL = page.url()
  const {origin, pathname} = new URL(pageURL)
  const target=new Set(await page.evaluate(()=>[...document.querySelectorAll('link[rel~="icon"],link[rel="modulepreload"],link[rel="preload"],link[rel="prefetch"]')].slice(0,200).map(e=>e.href)))
  const inline = await page.evaluate(() => {
   let budget = 500000
   const sources = []
   for (const script of document.querySelectorAll('script[type="module"]:not([src])')) {
    if (sources.length === 32) break
    const code = script.textContent
    if (code.length > budget) continue
    budget -= code.length
    sources.push(code)
   }
   return sources
  })
  for (const code of inline) dependencies(pathname,code,pageURL,target)
  // Hydration can remove preload and prefetch links from the active DOM.
  const connections = new Set()
  for(const d of docs){
   if(d.origin!==origin)continue
   galleryImages(d.bytes.toString(),target)
   for(const [tag] of d.bytes.toString().matchAll(/<link\b[^>]{1,1800}>/gi)){
    if(target.size>=500)break
    const rel=tag.match(/\brel=["'](icon|apple-touch-icon|prefetch|preload|modulepreload|preconnect)["']/i)?.[1]
    if(!rel)continue
    const href=tag.match(/\bhref=["']([^"']+)["']/i)?.[1]
    if(href)try{
     const url = new URL(href.replaceAll('&amp;','&'),d.origin+d.path)
     if(rel.toLowerCase()==='preconnect')connections.add(url.origin)
     else target.add(url.href)
    }catch{}
   }
  }
  const variants=await page.evaluate(()=>[...new Set([...document.querySelectorAll('img[src],img[srcset],picture source[srcset]')].flatMap(img=>[img.src,...img.srcset.split(',').map(v=>v.trim().split(/\s+/)[0])]).filter(v=>v&&!v.startsWith('data:')))].slice(0,120))
  for(const ref of variants){try{target.add(new URL(ref,pageURL).href)}catch{}}
  const cdnAssets = [...remote.missingImages(target), ...remote.missingFonts(connections)]
  const knownPaths = new Set([...target].map(value => value.split('?')[0]))
  for(const d of docs){
   if(d.origin!==origin)continue
   for(const hit of d.bytes.toString().matchAll(/(?:^|["'\s(\\])((?:\/)?_next\/static\/[\w.~/-]+\.(?:js|css|woff2?|ttf|otf)|\/api\/media\/[\w.~/-]+\.(?:webp|avif|png|jpe?g|gif))(?:\?[^"'\s\\)]*)?/gi)){
    if(target.size>=500)break
    const u=new URL('/'+hit[1].replace(/^\//,''),origin)
    if(!knownPaths.has(u.href)&&reservedPath(u.href,origin))target.add(u.href)
   }
  }
  for(const url of empty.values())if(new URL(url).origin===origin)target.add(url)
  const scanned = new Set(), requested = new Set()
  let scanBudget = 16000000
  // Up to three layers, e.g. a deferred module, its glTF, then its textures.
  for (let depth = 0; depth < 3 && requested.size < 100; depth++) {
   for (const [path, data] of entries) {
    if (scanned.has(path) || !/\.(?:m?js|css|gltf)$/i.test(path)) continue
    if (data.length > 5000000 || data.length > scanBudget) continue
    scanned.add(path)
    scanBudget -= data.length
    dependencies(path, data, pageURL, target)
   }
   const urls = []
   for (const url of target) {
    if (requested.size >= 100) break
    let key
    try { key = storedPath(url,origin) } catch { continue }
    if (!key || entries.has(key) || requested.has(key)) continue
    if (key.startsWith(isolated+'/') && !reservedPath(url,origin)) continue
    if (!sceneAsset.test(key) && !supplementalFile.test(key)) continue
    requested.add(key)
    urls.push(url)
   }
   if (depth === 0) {
    for (const url of cdnAssets) {
     if (requested.size >= 100) break
     requested.add(url)
     urls.push(url)
    }
   }
   if (!urls.length) break
   await page.evaluate(fetchSupplemental,urls)
   await Promise.allSettled(urls.map(url => loading.get(url)))
   target.clear()
  }
 }
 return {record,observe,write,supplement,warn:s=>issues.add(s)}
}
