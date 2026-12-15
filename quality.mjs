import {saveRenderedPages} from './preview-server.mjs'
import {lock,preview} from './quality-runtime.mjs'
import {localize,repair} from './quality-repair.mjs'
import {measure} from './quality-measure.mjs'
const average=rows=>rows.length?Math.round(rows.reduce((n,r)=>n+r.similarity,0)*10/rows.length)/10:null
export async function verify(ctx,run=preview){
 const {j,files,pages}=ctx
 lock(files)
 const repairs=localize(ctx),attempts=[]
 if(ctx.interactive){
  const media=[...ctx.observed.keys()].map(s=>new URL(s).pathname).filter(s=>/\.(mp3|webm|mp4|ogg)$/i.test(s)&&!files['public'+s])
  if(media.length){
   j.status='Repairing partial media downloads'
   repairs.push(...await repair(ctx,media))
  }
 }
 let result,build='failed'
 for(let attempt=1;attempt<=2;attempt++){
  ctx.signal?.throwIfAborted()
  j.status=attempt===1?'Verifying production build':'Retrying production build'
  try{
   const report=await run(files,async base=>{
    ctx.signal?.throwIfAborted()
    const report=await measure(ctx,base)
    if(!ctx.interactive)try{await saveRenderedPages(base,pages,ctx.put)}
    catch{report.warnings.push('React preview unavailable. Open the downloaded project locally.')}
    return report
   },ctx.signal)
   build='passed'
   attempts.push({attempt,missing:report.missing,errors:report.errors})
   result=report
   if(attempt===2)break
   if(report.missing.length){
    j.status='Repairing missing resources'
    const fixed=await repair(ctx,report.missing)
    repairs.push(...fixed)
    if(fixed.length){result=null;build='failed';continue}
   }
   if(!report.frames.length)continue
   break
  }catch(e){
   ctx.signal?.throwIfAborted()
   attempts.push({attempt,failure:e.message.replaceAll(process.cwd(),'[project]').slice(0,850)})
   if(attempt===2&&!result)throw Error('Verification failed twice. '+e.message.slice(-230))
  }
 }
 const {frames,motion,missing,errors,warnings,external}=result
 warnings.push(...(j.notes||[]))
 const layouts=frames.filter(f=>f.name.startsWith('page-')),moves=frames.filter(f=>f.name.startsWith('motion-'))
 const review=layouts.length!==pages.length*3||motion.length!==pages.length||frames.some(f=>f.similarity<95)||missing.length||errors.length||warnings.length
 const alsoMissingOnSource=missing.filter(path=>ctx.sourceFailures?.has(path))
 const summary={build,alsoMissingOnSource,review:!!review,layout:average(layouts),motion:average(moves),frames,attempts:attempts.length,repairs,errors,missing,external,warnings,webgl:motion.some(m=>m.webgl),canvas:motion.some(m=>m.canvas),actions:[...new Set(motion.flatMap(m=>m.actions))]}
 if(files['capture.json'])j.assets=JSON.parse(Buffer.from(files['capture.json']).toString()).files.length
 return {summary,attempts,motion,snapshots:result.checked,method:'Percentage of pixels with all RGB channels within 16. Unweighted average across frames per category. Review when a frame falls below 95%, measurements are incomplete, or local issues appear. External services excluded. 3D checked by visible canvas and rendered frames, not scene source.'}
}
