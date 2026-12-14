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
const env={...paths,NEXT_TELEMETRY_DISABLED:'1',NODE_ENV:'production',TMP:home,TEMP:home,TMPDIR:home,npm_config_cache:path.resolve('work/npm-cache')}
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
export async function preview(files,callback){
 if(!fs.existsSync(next))throw Error('Verification dependencies missing under work/quality-runtime')
 const dir=fs.mkdtempSync(path.join(home,'job-'))
 let child,tail=''
 function run(...args){
  const p=spawn(process.execPath,[next,...args],{cwd:dir,env,stdio:['ignore','pipe','pipe'],windowsHide:true})
  for(const stream of [p.stdout,p.stderr])stream.on('data',v=>tail=(tail+v).slice(-4000))
  return p
 }
 try{
  for(const [key,data] of Object.entries(files)){
   if(key.startsWith('reference/'))continue
   if(!/^(public\/|pages\/[\w-]+\.jsx$|components\/[\w-]+\/\w+\.jsx$|(?:next|postcss)\.config\.mjs$|package(?:-lock)?\.json$|styles\.css$)/.test(key))continue
   if(/[\\:\x00-\x1f]/.test(key)||key.split('/').some(x=>!x||x==='.'||x==='..'||/[ .]$/.test(x)))throw Error('Invalid preview path')
   const file=path.resolve(dir,key)
   if(!file.startsWith(dir+path.sep))throw Error('Invalid preview destination')
   fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data)
  }
  child=run('build','--webpack')
  const timer=setTimeout(()=>child.kill(),120000)
  let result
  try{result=await once(child,'exit')}finally{clearTimeout(timer)}
  if(result[0]!==0)throw Error('Compilation failed. '+tail.slice(-750))
  const n=await port(),base='http://127.0.0.1:'+n
  child=run('start','-H','127.0.0.1','-p',String(n))
  for(let i=0;i<100;i++){
   if(child.exitCode!=null)throw Error('Preview failed. '+tail.slice(-450))
   try{const r=await fetch(base+'/',{method:'HEAD',redirect:'manual',signal:AbortSignal.timeout(900)});if(r.status<500)return await callback(base)}catch(e){if(e.name!=='TimeoutError'&&e.message!=='fetch failed')throw e}
   await delay(200)
  }
  throw Error('Preview server did not respond.')
 }finally{
  if(child&&child.exitCode===null&&!child.signalCode){
   const done=once(child,'exit').catch(()=>{})
   child.kill();await Promise.race([done,delay(2400)])
  }
  if(path.dirname(dir)===home&&/^job-[a-z0-9]{6}$/i.test(path.basename(dir))&&!fs.lstatSync(dir).isSymbolicLink()){
   try{fs.rmSync(dir,{recursive:true,maxRetries:4,retryDelay:200})}catch{console.warn('Could not remove temporary preview',path.basename(dir))}
  }
 }
}
