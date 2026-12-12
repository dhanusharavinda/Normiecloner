// In a throwaway GET-only browser tab, sample media choices in an indexed gallery.
// Ignore navigational, form and purchase controls. Never follow a gallery click.
export async function gallery(page){
 const selector='button[type="button"][data-index]:is([data-model],[data-showcase],[data-card])'
 const candidates=await page.locator(selector).evaluateAll(nodes=>nodes.map((b,i)=>{
  const name=[b.textContent,b.getAttribute('aria-label'),b.name,b.id].join(' ')
  const gallery=b.parentElement
  if(!gallery||b.disabled||b.form||b.closest('form,a,[contenteditable]')||b.hasAttribute('onclick')||b.hasAttribute('formaction')||b.hasAttribute('data-action')||/buy|pay|sign|order|cart|checkout|delete|submit|log.?in|subscribe|book now|download/i.test(name))return null
  if(gallery.querySelectorAll(':scope > button[type="button"][data-index]').length<2)return null
  if(![b.dataset.model,b.dataset.showcase,b.dataset.card].filter(Boolean).some(x=>/\.(glb|gltf|png|webp|avif|jpe?g|svg|mp4|webm)(?:[?|#]|$)/i.test(x)))return null
  return i
 }).filter(i=>i!==null).slice(0,12))
 if(!candidates.length)return 0
 const origin=new URL(page.url()).origin
 await page.route('**/*',r=>{
  const req=r.request(),u=new URL(req.url())
  if(req.isNavigationRequest()||req.method()!=='GET'||u.origin!==origin||!/\.(?:webp|avif|jpe?g|png|svg|glb|gltf|mp4|webm|ktx2|gif|woff2?|bin|m?js|css)$/i.test(u.pathname))return r.abort()
  return r.fallback()
 })
 const group=page.locator(selector)
 await group.nth(candidates[0]).evaluate(b=>b.parentElement.scrollIntoView({block:'center',behavior:'instant'}),null,{timeout:1800})
 await page.waitForTimeout(1100)
 let count=0
 for(const i of candidates){
  const changed=await group.nth(i).evaluate(b=>{
   if(b.matches('.is-active, [aria-pressed=true], [aria-selected=true]')||b.form||b.disabled||b.closest('a,form'))return false
   b.click()
   return true
  },null,{timeout:1400})
  if(changed){count++;await page.waitForTimeout(1550)}
 }
 await page.waitForTimeout(750)
 return count
}
