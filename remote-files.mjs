import {createHash} from 'node:crypto'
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
 function install(docs,add,issues,styles=new Map()){
  const roots=new Map(),known=new Map(),integrities=new Map()
  const eligible=new Set()
  const vals=[...collected.values()]
  const mirrors=mirroredScripts(docs,vals)
  for(const file of vals){
   if(file.type==='script'&&vals.some(x=>x.type==='stylesheet'&&x.u.origin===file.u.origin)&&docs.some(d=>d.bytes.includes(file.u.origin)))eligible.add(file.u.origin)
  }
  for(const f of vals){
   const {u,type,key}=f
   const mirrored=mirrors.has(u.origin)&&f.javascript&&(wpCore.test(key)||wpSite.test(key))
   if(type==='script'&&!eligible.has(u.origin)&&!mirrored)continue
   if(!eligible.has(u.origin)&&!['font','stylesheet'].includes(type)&&!docs.some(d=>d.bytes.includes(u.href))&&!vals.some(x=>x.type==='stylesheet'&&x.data.includes(u.href)))continue
   const prefix='/__cdn/'+createHash('sha256').update(u.origin).digest('hex').slice(0,14)
   if(eligible.has(u.origin))roots.set(u.origin,prefix)
   known.set(u.href,prefix+key)
   if(type==='stylesheet')styles.set(u.href,(prefix+key).replaceAll(' ','%20'))
  }
  const replace=s=>{
   for(const [url,file] of known)s=s.replaceAll(url,file.replaceAll(' ','%20'))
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
   let html=replace(raw)
   // A widget loaded from a blocked domain may have a void initialization hook.
   // Only guard a standalone load callback whose sole operation is window.NAME.init(...).
   html=html.replace(/(window\.addEventListener\(\s*["']load["']\s*,\s*function\s*\(\s*\)\s*\{\s*window\.)([a-zA-Z_$][\w$]*)\.init\(([^()]{0,1200})\)(?=\s*;?\s*\}\s*\))/g,'$1$2?.init?.($3)')
   for(const [before,after] of integrities)html=html.replaceAll(before,after)
   doc.bytes=Buffer.from(html)
  }
  return [...known.entries()].map(([url,path])=>({origin:new URL(url).origin,path}))
 }
 return {observe,install}
}
