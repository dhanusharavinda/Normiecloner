// Stiff's desktop intro pauses a ScrollSmoother that only exists above
// 768px. A narrow desktop iframe needs the site's own mobile intro too.
// Match both local scripts before changing this one site-local predicate.
const origin = 'https://stiff.madebybuzzworthy.com'
const predicate =
  /function isMobile\(\) \{\s*return (?=\/[A-Za-z| ]{1,160}\/i\.test\(navigator\.userAgent\);\s*\})/
const setup =
  /function smoothScroll\(\) \{\s*if\(!isMobile\(\) && window\.innerWidth > 768 \) \{\s*smoother = ScrollSmoother\.create\(\{/

function source(bytes, max) {
  if ((!Buffer.isBuffer(bytes) && typeof bytes !== 'string') || bytes.length > max) return ''
  const text = bytes.toString()
  return text.includes('\uFFFD') ? '' : text
}

export function repairStiffScroll(pageURL, vars, main) {
  if (typeof pageURL !== 'string' || !URL.canParse(pageURL)) return null
  const page = new URL(pageURL)
  if (page.origin !== origin || page.username || page.password || page.pathname !== '/') return null
  const code = source(vars, 16_384)
  if (!predicate.test(code) || !setup.test(code) || code.split('function isMobile(').length !== 2) return null
  const entry = source(main, 65_536)
  const desktop = entry.indexOf('if(!isMobile() && document.querySelector(".home")')
  const setupCall = entry.indexOf('smoothScroll()', desktop)
  const pause = entry.indexOf('smoother.paused(true)', setupCall)
  const resume = entry.indexOf('smoother.paused(false)', pause)
  const mobile = entry.indexOf('if(isMobile() && document.querySelector(".home")', resume)
  if (desktop < 0 || setupCall < 0 || pause < 0 || resume < 0 || mobile < 0) return null
  return Buffer.from(code.replace(predicate, '$&window.innerWidth <= 768 || '))
}
