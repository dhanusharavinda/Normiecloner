import {localPath} from './archive.mjs'
import {createHash} from 'node:crypto'
const sha=b=>createHash('sha256').update(b).digest('hex')
const supported=/\.(?:png|avif|webp|gif|svg|jpe?g|ico|woff2?|otf|ttf|mp3|mp4|webm|wav|ogg|glb|gltf|vrm|ktx2|bin)$/i
function manifest(files,edits){
 if(!files['capture.json'])return
 const data=JSON.parse(Buffer.from(files['capture.json']).toString())
 for(const file of edits){
  const b=files['public'+file]
  const row={file,bytes:b.length,sha256:sha(b)}
  const present=data.files.find(f=>f.file===file)
  if(present)Object.assign(present,row)
  else data.files.push(row)
 }
 files['capture.json']=Buffer.from(JSON.stringify(data,null,2))
}
export function localize({files,pages,observed}){
 const changes=[],origins=new Set(pages.map(p=>new URL(p.url).origin))
 const targets=new Map()
 for(const u of observed.keys()){
  const origin=new URL(u).origin
  if(!origins.has(origin))continue
  const key=localPath(u,origin)
  if(!key||!files['public'+key]||!supported.test(key))continue
  targets.set(u,encodeURI(key))
 }
 if(!targets.size)return changes
 for(const [name,bytes] of Object.entries(files)){
  if(!/^public\/__capture\/page-\d+\.html$/.test(name))continue
  const html=Buffer.from(bytes).toString()
  if(html.includes('\uFFFD'))continue
  const fixed=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>|<(?:img|audio|source|video|link)\b[^>]*>/gi,tag=>{
   if(/^<script/i.test(tag))return tag
   return tag.replace(/(\s(?:src|srcset|poster|href|data-src)=["'])([^"']+)/gi,(m,prefix,value)=>prefix+value.replace(/https?:\/\/[^\s,]+/g,url=>{
    const dest=targets.get(url.replaceAll('&amp;','&'))
    if(dest)changes.push('Localized '+dest)
    return dest||url
   }))
  })
  if(fixed!==html)files[name]=Buffer.from(fixed)
 }
 return [...new Set(changes)]
}
export async function repair({ctx,files,pages,observed},missing){
 const origins=new Set(pages.map(p=>new URL(p.url).origin)),matches=new Map()
 for(const href of observed.keys()){
  const u=new URL(href)
  if(!origins.has(u.origin)||u.username||u.password||u.port||!supported.test(u.pathname))continue
  const key=localPath(href,u.origin)
  if(!key||files['public'+key])continue
  const existing=matches.get(key)
  matches.set(key,existing===undefined?href:null)
 }
 // Some scripts choose different media variants per visit. Only allow a
 // same-origin sibling in a known media tree whose stem occurs in a saved bundle.
 if(origins.size===1){
  const [origin]=origins
  const scripts=Object.entries(files).filter(([p,b])=>/^public\/(?!__cdn\/).*\.m?js$/.test(p)&&b.length<6000000).map(([,b])=>Buffer.from(b))
  const trees=new Set([...observed.keys()].filter(s=>new URL(s).origin===origin&&/\.(webm|mp4|mp3|ogg)$/i.test(new URL(s).pathname)).map(s=>new URL(s).pathname.split('/').slice(0,4).join('/')))
  for(const path of missing.slice(0,50)){
   if(!/^\/(?:[\w-]+\/){4,12}[\w-]{5,100}\.(webm|mp4|mp3|ogg)$/i.test(path)||!trees.has(path.split('/').slice(0,4).join('/')))continue
   if(matches.has(path)||files['public'+path])continue
   const stem=path.split('/').pop().split('.')[0]
   if(scripts.some(b=>b.includes('"'+stem+'#')||b.includes("'"+stem+'#')||b.includes(path)))matches.set(path,origin+path)
  }
 }
 let available=200000000-Object.entries(files).reduce((s,[k,b])=>s+(k.startsWith('public/')?b.length:0),0)
 const saved=[],deadline=Date.now()+65000
 const page=await ctx.newPage()
 try{
  const bases=new Set([...origins].map(s=>s+'/__local_build_recovery__'))
  await page.route('**/*',r=>bases.has(r.request().url())?r.fulfill({contentType:'text/html',body:'<title>Restore</title>'}):r.fallback())
  for(const path of [...new Set(missing)].filter(x=>supported.test(x)).slice(0,24)){
   const key=localPath(new URL(path,'http://preview.invalid').href,'http://preview.invalid')
   const url=matches.get(key)
   if(Date.now()>deadline||available<=0)break
   if(!url)continue
   try{
    const blank=new URL(url).origin+'/__local_build_recovery__'
    if(page.url()!==blank)await page.goto(blank,{timeout:4000})
    // Read in bounded chunks. Chromium can evict large responses from its
    // debugging cache before response.body() gets a chance to retrieve them.
    const stream=await page.evaluateHandle(async u=>{
     const r=await fetch(u,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.timeout(26000)})
     if(r.status!==200||Number(r.headers.get('content-length'))>32000000||!/^((image|audio|video|font|model)\/|application\/(?:octet-stream|font-woff|vnd.ms-fontobject))/i.test(r.headers.get('content-type')||''))return null
     return r.body.getReader()
    },url)
    const parts=[]
    let size=0,complete=false
    try{
     while(size<=Math.min(32000000,available)){
      const chunk=await stream.evaluate(async reader=>{
       if(!reader)return null
       const blocks=[]
       let n=0
       while(n<786432){
        const {done,value}=await reader.read()
        if(done)break
        blocks.push(value)
        n+=value.length
       }
       if(!n)return ''
       return new Promise((ok,fail)=>{
        const f=new FileReader()
        f.onerror=()=>fail(Error('Media read failed'))
        f.onload=()=>ok(f.result.split(',')[1])
        f.readAsDataURL(new Blob(blocks))
       })
      })
      if(chunk===null)break
      if(!chunk){complete=true;break}
      const block=Buffer.from(chunk,'base64')
      size+=block.length
      parts.push(block)
     }
    }finally{
     if(!complete)await stream.evaluate(reader=>reader?.cancel()).catch(()=>{})
     await stream.dispose()
    }
    if(!complete||!size)continue
    const bytes=Buffer.concat(parts)
    files['public'+key]=bytes; saved.push(key);available-=bytes.length
   }catch{}
  }
 }finally{await page.close()}
 manifest(files,saved)
 return saved.map(s=>'Recovered '+s)
}
