// The same readiness check runs on the original, the local preview and npm run check.
export async function settle(page,delay=8500,maxWait=22000){
 await page.waitForTimeout(delay)
 const result=await page.evaluate(async(maxWait)=>{
  const sleep=ms=>new Promise(r=>setTimeout(r,ms))
  const blocked=()=>{
   const root=document.documentElement,body=document.body
   if(!body)return true
   if([root,body].some(e=>e.matches('[aria-busy=true],[data-loading]:not([data-loading="false"]):not([data-loading="0"])')))return true
   const top=document.elementFromPoint(innerWidth*.5,innerHeight*.5)
   if(top?.closest('button,a,input,[role=button]'))return false
   return Array.from(document.querySelectorAll('[class*="preloader" i],[id*="preloader" i],.loading-screen,#loader,.loader,[role=progressbar]')).slice(0,60).some(el=>{
    const box=el.getBoundingClientRect()
    if(box.width<innerWidth*.75||box.height<innerHeight*.7||box.top>innerHeight*.3||box.bottom<innerHeight*.7)return false
    if(!el.checkVisibility({opacityProperty:true,visibilityProperty:true}))return false
    const style=getComputedStyle(el)
    return (style.position==='fixed'||el.contains(top))&&style.visibility!=='hidden'&&+style.opacity>0.04&&!el.querySelector('button,a[href],[role=button]')
   })
  }
  const start=performance.now()
  let loading=blocked(),didWait=loading
  while(loading&&performance.now()-start<maxWait){await sleep(240);loading=blocked()}
  // A scene can stream its meshes and textures behind a canvas-only loader.
  // Give both the source and local copy the same time for decoding and the
  // entrance animation, measured from the last scene resource, not navigation.
  const sceneEnd=()=>{
   let last=0
   for(const resource of performance.getEntriesByType('resource')){
    if(/\.(?:glb|gltf|vrm|drc|basis|ktx2?|dds|hdr|exr|glsl|vert|frag|wgsl)(?:[?#]|$)/i.test(resource.name))
     last=Math.max(last,resource.responseEnd)
   }
   return last
  }
  const deadline=Math.min(start+maxWait,performance.now()+10500)
  let end=sceneEnd()
  while(end&&performance.now()<deadline&&performance.now()-end<6500){
   await sleep(280)
   end=sceneEnd()
  }
  if(end)loading=blocked()
  await Promise.race([document.fonts.ready,sleep(3200)])
  if(!loading&&(didWait||document.querySelector('script[src*="/_next/static/"]'))){
   // Allow the entrance animation and scroll-dependent layout to reach their resting state.
   await sleep(1950)
   let prev=0,n=0
   for(let i=0;i<12&&n<3;i++){
    const height=document.documentElement.scrollHeight
    n=prev===height?n+1:0
    prev=height
    await sleep(175)
   }
  }
  return {loading,waited:Math.round(performance.now()-start)}
 },maxWait)
 return result
}
