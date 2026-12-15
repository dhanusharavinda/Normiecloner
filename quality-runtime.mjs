import fs from 'node:fs'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import net from 'node:net'
const home=path.resolve(import.meta.dirname,'work/quality-runtime')
const next=path.join(home,'node_modules/next/dist/bin/next')
// The verifier needs Node and OS paths, never the Studio's AI credentials.
const paths=Object.fromEntries(Object.entries(process.env).filter(([key])=>
 /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|LANG|LC_ALL)$/i.test(key)))
// The pinned Next build allocates one fewer worker than its CPU budget.
// Bound each verifier independently of how many host CPUs the VPS reports.
const env={...paths,NEXT_TELEMETRY_DISABLED:'1',NODE_ENV:'production',CIRCLE_NODE_TOTAL:'2',RAYON_NUM_THREADS:'2',
 TMP:home,TEMP:home,TMPDIR:home,npm_config_cache:path.resolve(import.meta.dirname,'work/npm-cache')}
export function lock(files){
 const pkg=JSON.parse(Buffer.from(files['package.json']).toString())
 const deps=JSON.parse(fs.readFileSync(path.join(home,'package.json')))
 for(const key of ['dependencies','devDependencies'])if(JSON.stringify(pkg[key])!==JSON.stringify(deps[key]))throw Error('Refresh the verification dependency set.')
 files['package-lock.json']=fs.readFileSync(path.join(home,'package-lock.json'))
}
async function port(){
 const socket=net.createServer()
 socket.listen(0,'127.0.0.1')
 await once(socket,'listening')
 const n=socket.address().port
 await new Promise(r=>socket.close(r))
 return n
}
function timeout(signal,ms){
 const limit=AbortSignal.timeout(ms)
 return signal?AbortSignal.any([signal,limit]):limit
}
async function stop(child){
 if(!child?.pid||child.exitCode!==null||child.signalCode)return
 const done=once(child,'exit').catch(()=>{})
 const force=setTimeout(()=>{
  if(child.exitCode===null&&!child.signalCode)child.kill('SIGKILL')
 },2400)
 try{child.kill();await done}finally{clearTimeout(force)}
}
export async function preview(files,callback,signal){
 signal?.throwIfAborted()
 if(!fs.existsSync(next))throw Error('Verification dependencies missing under work/quality-runtime')
 const dir=await fs.promises.mkdtemp(path.join(home,'job-'))
 let child,tail=''
 function run(...args){
  const p=spawn(process.execPath,[next,...args],{cwd:dir,env,stdio:['ignore','pipe','pipe'],windowsHide:true})
  for(const stream of [p.stdout,p.stderr])stream.on('data',v=>tail=(tail+v).slice(-4000))
  return p
 }
 try{
  const created=new Set([dir])
  for(const [key,data] of Object.entries(files)){
   signal?.throwIfAborted()
   if(key.startsWith('reference/'))continue
   if(!/^(public\/|pages\/[\w-]+\.jsx$|components\/[\w-]+\/\w+\.jsx$|(?:next|postcss)\.config\.mjs$|package(?:-lock)?\.json$|styles\.css$)/.test(key))continue
   if(/[\\:\x00-\x1f]/.test(key)||key.split('/').some(x=>!x||x==='.'||x==='..'||/[ .]$/.test(x)))throw Error('Invalid preview path')
   const file=path.resolve(dir,key)
   if(!file.startsWith(dir+path.sep))throw Error('Invalid preview destination')
   const folder=path.dirname(file)
   if(!created.has(folder)){
    await fs.promises.mkdir(folder,{recursive:true})
    created.add(folder)
   }
   await fs.promises.writeFile(file,data,{signal})
  }
  signal?.throwIfAborted()
  child=run('build','--webpack')
  const limit=timeout(signal,120000)
  let result
  try{result=await once(child,'exit',{signal:limit})}
  catch(error){
   signal?.throwIfAborted()
   if(limit.aborted)throw Error('Compilation timed out.')
   throw error
  }
  if(result[0]!==0)throw Error('Compilation failed. '+tail.slice(-750))
  const n=await port(),base='http://127.0.0.1:'+n
  signal?.throwIfAborted()
  child=run('start','-H','127.0.0.1','-p',String(n))
  await once(child,'spawn')
  const deadline=Date.now()+20000
  while(Date.now()<deadline){
   signal?.throwIfAborted()
   if(child.exitCode!==null||child.signalCode)throw Error('Preview failed. '+tail.slice(-450))
   let response
   try{response=await fetch(base+'/',{method:'HEAD',redirect:'manual',signal:timeout(signal,900)})}
   catch(e){
    signal?.throwIfAborted()
    if(e.name!=='TimeoutError'&&e.message!=='fetch failed')throw e
   }
   // Only retry readiness probes. A measurement timeout must return to the
   // outer verifier, which limits the total number of comparison attempts.
   if(response?.status<500)return await callback(base)
   await delay(200,undefined,{signal})
  }
  throw Error('Preview server did not respond.')
 }finally{
  await stop(child)
  if(path.dirname(dir)===home&&/^job-[a-z0-9]{6}$/i.test(path.basename(dir))){
   try{await fs.promises.rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:200})}
   catch{console.warn('Could not remove temporary preview',path.basename(dir))}
  }
 }
}
