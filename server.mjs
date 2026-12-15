import {siteOrigin,homePage,renderShell,publicAsset} from './metadata.mjs'
import {previewAPI} from './preview-server.mjs'
import {build} from './clone-build.mjs'
import fs from 'node:fs'
import http from 'node:http'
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
const studio=createStudio({
 curatedOnly:true,
 capturedOnly:true,
 origin,directory:path.resolve('work',port===4177?'studio':'studio-qa'),
 resolveArchive:file=>path.join(rootFor(file),'downloads',file),
})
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
