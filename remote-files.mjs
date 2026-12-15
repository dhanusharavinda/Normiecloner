import {createHash} from 'node:crypto'
import {parse} from 'parse5'
export const sceneAsset = /\.(?:wasm|glb|gltf|vrm|bin|drc|basis|ktx2?|dds|hdr|exr|glsl|vert|frag|wgsl)$/i
const hash=(alg,b)=>createHash(alg).update(b).digest('base64')
const ignored=/(?:analytics|tagmanager|doubleclick|pixel\.|cookieyes|googletag|recaptcha|facebook\.net|hotjar|sentry|segment\.com|auth0|intercom|stripe\.com)/i
// Optimizers often inline all CSS and move WordPress scripts to a static
// mirror. Require both core and site assets in the markup and only retain
// JavaScript the top-level page actually loaded from those directories.
const wpCore=/^\/wp-includes\/js\//i
const wpSite=/^\/wp-content\/(?:plugins|themes|uploads|cache\/min\/\d+\/wp-content)\//i
function mirroredScripts(docs,files){
 const mirrors=new Set()
 for(const doc of docs){
  const core=new Set(),site=new Set()
  for(const file of files){
   if(file.type!=='script'||!file.javascript||!doc.bytes.includes(file.u.href))continue
   if(wpCore.test(file.key))core.add(file.u.origin)
   if(wpSite.test(file.key))site.add(file.u.origin)
  }
  for(const origin of core)if(site.has(origin))mirrors.add(origin)
 }
 return mirrors
}
// A dependency can live on a different CDN from the site's styles.
// Retain just the exact observed script whose bytes match the page's SRI.
function pinnedScripts(docs, collected) {
 const pins = new Set()
 const hashes = new Map()
 for (const doc of docs) {
  if (!doc.bytes.includes('integrity')) continue
  const nodes = [parse(doc.bytes.toString())]
  while (nodes.length) {
   const node = nodes.pop()
   for (const child of node.childNodes || []) nodes.push(child)
   if (node.tagName !== 'script') continue
   const src = node.attrs.find(a => a.name === 'src')?.value
   const integrity = node.attrs.find(a => a.name === 'integrity')?.value
   if (!src || !integrity || pins.has(src)) continue
   const file = collected.get(src)
   if (file?.type !== 'script' || !file.javascript) continue
   const digests = integrity.split(/\s+/)
   const alg = ['sha512', 'sha384', 'sha256'].find(key => digests.some(d => d.startsWith(key + '-')))
   if (!alg) continue
   const key = alg + ':' + src
   if (!hashes.has(key)) hashes.set(key, alg + '-' + hash(alg,file.data))
   if (digests.includes(hashes.get(key))) pins.add(src)
  }
 }
 return pins
}
export function remoteFiles(localPath){
 const collected=new Map()
 let used=0
 async function observe(res,origin){
  const u=new URL(res.url()),type=res.request().resourceType()
  if(u.origin===origin||u.protocol!=='https:'||u.username||u.password||u.port||ignored.test(u.hostname))return
  const scene=sceneAsset.test(u.pathname)
  if(!['script','stylesheet','font','fetch','media','image'].includes(type)&&!(scene&&type==='xhr'))return
  if(used>=90000000||collected.size>=2500)return
  try{if(res.request().frame().parentFrame())return}catch{return}
  let key=localPath(u.href,u.origin)
  if(type==='stylesheet'&&!key&&/^text\/css\b/i.test(res.headers()['content-type']||'')){
   key='/styles/'+createHash('sha256').update(u.href).digest('hex').slice(0,20)+'.css'
  }
  if(type==='font'&&!key){
   const mime=(res.headers()['content-type']||'').split(';')[0].toLowerCase()
   const ext={'font/woff2':'woff2','font/woff':'woff','font/otf':'otf','font/ttf':'ttf','application/font-woff':'woff','application/font-woff2':'woff2'}[mime]
   if(ext)key='/fonts/'+createHash('sha256').update(u.href).digest('hex').slice(0,20)+'.'+ext
  }
  if(!key||collected.has(u.href)||res.status()!==200||res.request().method()!=='GET')return
  if(type==='fetch'&&!scene&&!/\.(webm|mp4|mp3|ogg|png|avif|webp|jpe?g|woff2?)$/i.test(key))return
  const headers=res.headers()
  if(/html/i.test(headers['content-type'])||Number(headers['content-length'])>40000000)return
  if(type==='script'&&(!/\.m?js$/i.test(key)||ignored.test(key)))return
  const data=await res.body()
  if(!data.length||data.length>40000000||used+data.length>90000000||collected.size>=2500||collected.has(u.href))return
  used+=data.length
  const javascript=/^(?:text|application)\/(?:javascript|ecmascript|x-javascript)\b/i.test(headers['content-type']||'')
  collected.set(u.href,{key,u,data,type,javascript})
 }
 // Additional responsive images and icons must be direct page references
 // in a public CDN folder already used by the top-level page.
 function missingImages(target) {
  const folders = new Set()
  for (const {u,type} of collected.values()) {
   if (type === 'image') folders.add(new URL('.',u).href)
  }
  const images = []
  for (const raw of target) {
   if (images.length >= 24) break
   if (!URL.canParse(raw) || collected.has(raw)) continue
   const u = new URL(raw)
   if (u.protocol !== 'https:' || u.username || u.password || u.port || u.search || u.hash) continue
   if (!folders.has(new URL('.',u).href) || !/\.(?:png|avif|webp|jpe?g)$/i.test(u.pathname)) continue
   if (localPath(u.href,u.origin)) images.push(u.href)
  }
  return images
 }
 // Hover labels and delayed sections can use a second face. Only consider
 // literal font URLs in CSS already loaded from a linked font provider.
 function missingFonts(connections) {
  const fonts = new Set()
  let remaining = 1000000
  for (const {type,data} of collected.values()) {
   if (!connections.size || fonts.size >= 8) break
   if (type !== 'stylesheet' || data.length > remaining) continue
   remaining -= data.length
   for (const [rule] of data.toString().matchAll(/@font-face\s*\{[^}]{1,4096}\}/gi)) {
    if (fonts.size >= 8) break
    const src = rule.match(/url\(\s*["']?(https:\/\/[^()'"?#\s]{1,255}\.woff2)["']?\s*\)/i)?.[1]
    if (!src || collected.has(src) || !URL.canParse(src)) continue
    const u = new URL(src)
    if (!u.port && !ignored.test(u.hostname) && connections.has(u.origin) && localPath(src,u.origin)) fonts.add(u.href)
   }
  }
  return fonts
 }
 function install(docs,add,issues,styles=new Map()){
  const roots=new Map(),known=new Map(),integrities=new Map()
  const eligible=new Set()
  const vals=[...collected.values()]
  const mirrors=mirroredScripts(docs,vals)
  const pins=pinnedScripts(docs,collected)
  // An extensionless font stylesheet should not authorize its whole origin.
  const styleOrigins = new Set(vals.filter(x=>x.type==='stylesheet' && localPath(x.u.href,x.u.origin)).map(x=>x.u.origin))
  for(const file of vals){
   if(file.type==='script'&&styleOrigins.has(file.u.origin)&&docs.some(d=>d.bytes.includes(file.u.origin)))eligible.add(file.u.origin)
  }
  for(const f of vals){
   const {u,type,key}=f
   const mirrored=mirrors.has(u.origin)&&f.javascript&&(wpCore.test(key)||wpSite.test(key))
   if(type==='script'&&!eligible.has(u.origin)&&!mirrored&&!pins.has(u.href))continue
   if(!eligible.has(u.origin)&&!pins.has(u.href)&&!['font','stylesheet'].includes(type)&&!docs.some(d=>d.bytes.includes(u.href))&&!vals.some(x=>x.type==='stylesheet'&&x.data.includes(u.href)))continue
   const prefix='/__cdn/'+createHash('sha256').update(u.origin).digest('hex').slice(0,14)
   if(eligible.has(u.origin))roots.set(u.origin,prefix)
   known.set(u.href,prefix+key)
   if(type==='stylesheet')styles.set(u.href,(prefix+key).replaceAll(' ','%20'))
  }
  const replace=(s,html=false)=>{
   for(const [url,file] of known){
    const path=file.replaceAll(' ','%20')
    s=s.replaceAll(url,path)
    if(html&&url.includes('&'))s=s.replaceAll(url.replaceAll('&','&amp;'),path)
   }
   for(const [origin,prefix] of roots)s=s.replaceAll(origin+'/',prefix+'/').replaceAll('"'+origin+'"','"'+prefix+'"').replaceAll("'"+origin+"'","'"+prefix+"'")
   return s
  }
  for(const {u,type,data} of vals){
   const path=known.get(u.href)
   if(!path)continue
   let bytes=data
   if(type==='script'||type==='stylesheet'){
    let code=replace(data.toString())
    if(type==='stylesheet')code=code.replace(/url\(\s*['"]?([^"')]+)['"]?\s*\)/gi,(m,val)=>{
     if(val.startsWith('/__cdn/')||val.startsWith('data:')||val.startsWith('#'))return m
     try{const location=known.get(new URL(val,u.href).href);return location?'url("'+location.replaceAll(' ','%20')+'")':m}catch{return m}
    })
    bytes=Buffer.from(code)
    if(!data.equals(bytes)){
     for(const alg of ['sha256','sha384','sha512']){
      const before=alg+'-'+hash(alg,data)
      integrities.set(before,alg+'-'+hash(alg,bytes))
     }
    }
   }
   add(path,bytes)
  }
  for(const doc of docs){
   const raw=doc.bytes.toString()
   if(raw.includes('\uFFFD'))continue
   let html=replace(raw,true)
   // A widget loaded from a blocked domain may have a void initialization hook.
   // Only guard a standalone load callback whose sole operation is window.NAME.init(...).
   html=html.replace(/(window\.addEventListener\(\s*["']load["']\s*,\s*function\s*\(\s*\)\s*\{\s*window\.)([a-zA-Z_$][\w$]*)\.init\(([^()]{0,1200})\)(?=\s*;?\s*\}\s*\))/g,'$1$2?.init?.($3)')
   for(const [before,after] of integrities)html=html.replaceAll(before,after)
   doc.bytes=Buffer.from(html)
  }
  return [...known.entries()].map(([url,path])=>({origin:new URL(url).origin,path}))
 }
 return {observe,install,missingImages,missingFonts}
}
