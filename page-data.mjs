import {createHash} from 'node:crypto'
// A fresh, unauthenticated browser records only page-level GETs for exported public routes.
export function pageData(){
 const records=new Map()
 async function observe(response,origin){
  const u=new URL(response.url()),query=u.searchParams.get('_rsc')
  if(u.origin!==origin||!query||!/^[\w-]{1,96}$/.test(query)||u.searchParams.size!==1||!/^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]*$/i.test(u.pathname)||/^\/(?:api|_next)(\/|$)/i.test(u.pathname))return
  if(response.request().headers().rsc!=='1'||response.request().headers()['next-router-prefetch']||response.request().headers().authorization)return
  const key=u.origin+u.pathname+u.search
  if(records.has(key)||records.size>=24)return
  const data=componentBytes(await response.body())
  if(!data?.length||data.length>7500000||records.has(key))return
  records.set(key,{origin,path:u.pathname,query,data})
 }
 function install(docs,add,styles){
  const map=[]
  for(const {origin,path,query,data} of records.values()){
   if(!docs.some(d=>d.origin===origin&&d.path===path))continue
   const file='/__capture/data-'+createHash('sha256').update(data).digest('hex').slice(0,18)+'.bin'
   add(file,localStyles(data,styles))
   map.push({path,query,file})
  }
  if(map.length)add('/__capture/page-data.js',Buffer.from('('+replay.toString()+')('+JSON.stringify(map)+')'))
  return map
 }
 return {observe,install}
}
function replay(rows){
 const original=window.fetch.bind(window)
 window.fetch=async function(input,init){
  const request=input instanceof Request?input:null
  const u=new URL(request?.url??input,location.href)
  if(u.origin===location.origin&&u.searchParams.size===1&&u.searchParams.has('_rsc')&&(init?.method||request?.method||'GET').toUpperCase()==='GET'&&new Headers(init?.headers||request?.headers).get('RSC')==='1'){
   const row=rows.find(r=>r.path===u.pathname&&r.query===u.searchParams.get('_rsc'))
   if(row){
    const local=await original(row.file,{signal:init?.signal||request?.signal,credentials:'omit'})
    if(!local.ok)throw Error('Missing captured page data')
    const reply=new Response(local.body,{headers:{'Content-Type':'text/x-component','Cache-Control':'no-store'}})
    Object.defineProperty(reply,'url',{value:u.href})
    return reply
   }
  }
  return original(input,init)
 }
}
// Keep length-prefixed binary / UTF-8 rows byte-identical. Rewrite only ordinary
// line-delimited references to resources captured from the original stylesheet links.
export function localStyles(bytes,urls){
 if(!urls?.size)return bytes
 const pieces=[]
 for(let i=0;i<bytes.length;){
  const head=bytes.toString('ascii',i,Math.min(i+36,bytes.length))
  const sized=/^[0-9a-f]*:[TAOoUSsLlGgMmV]([a-f0-9]+),/.exec(head)
  if(sized){
   const end=i+sized[0].length+parseInt(sized[1],16)
   if(end>bytes.length)return bytes
   pieces.push(bytes.subarray(i,end));i=end
   continue
  }
  const newline=bytes.indexOf(10,i),end=newline<0?bytes.length:newline+1
  let row=bytes.toString('utf8',i,end)
  if(row.includes('\uFFFD'))return bytes
  if(row.includes('https://'))for(const [u,local] of urls)row=row.replaceAll(JSON.stringify(u),JSON.stringify(local))
  pieces.push(Buffer.from(row));i=end
 }
 return Buffer.concat(pieces)
}
// Some browser versions return text/x-component as Windows-1252 text encoded
// a second time. Restore UTF-8 only when the entire record round-trips.
export function componentBytes(input){
 const s=input.toString('utf8')
 if(s.includes('\uFFFD')||!/[ÂÃâð]/.test(s))return input
 const cp='€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ'
 const bytes=Buffer.alloc(s.length)
 for(let i=0;i<s.length;i++){
  let code=s.charCodeAt(i)
  if(code>255){
   const offset=cp.indexOf(s[i])
   if(offset===-1)return input
   code=128+offset
  }
  bytes[i]=code
 }
 const decoded=bytes.toString('utf8')
 if(decoded.includes('\uFFFD')||!Buffer.from(decoded,'utf8').equals(bytes))return input
 return bytes
}
