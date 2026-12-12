// Apply preferences before the first paint, including on private project pages.
;(() => {
  const root = document.documentElement
  try {
    if (localStorage.getItem('normieTheme') === 'dark') root.classList.add('dark')
    if (!['/', '/start'].includes(location.pathname) || location.search) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const reload = performance.getEntriesByType('navigation')[0]?.type === 'reload'
    if (!reload && sessionStorage.getItem('normieIntro')) return
    sessionStorage.setItem('normieIntro', 'seen')
    root.classList.add('intro')
    function finish(event) {
      if (event.type === 'animationend' && event.animationName !== 'revealHome') return
      root.classList.remove('intro')
      for (const type of ['pointerdown', 'keydown', 'animationend', 'pagehide']) {
        window.removeEventListener(type, finish)
      }
    }
    for (const type of ['pointerdown', 'keydown', 'animationend', 'pagehide']) {
      window.addEventListener(type, finish)
    }
  } catch {
    // Browsers blocking storage can open the app without the intro.
  }
})()
