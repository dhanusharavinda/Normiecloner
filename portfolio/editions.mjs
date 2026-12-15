// The same section IDs and field selectors drive live edits, public pages and ZIPs.
export function editionStyles(theme) {
  const scale = theme.headingScale
  const base = `
  html{scroll-behavior:smooth}
  .edition{--paper:${theme.background};--ink:${theme.ink};max-width:none;padding:0 4vw;isolation:isolate;overflow:clip}
  .edition header{position:relative;min-height:84px;gap:14px;z-index:3}
  .edition header strong{font:500 21px/1 var(--title);letter-spacing:-.05em;max-width:60%}
  .edition nav{display:flex;align-items:center;gap:2.6vw;flex-wrap:wrap;font-size:14px}
  .edition nav a{text-decoration:none}
  .edition nav a:hover{text-decoration:underline}
  .edition .intro{position:relative;min-height:calc(100svh - 84px);padding:4vh 0 7vh;display:grid;align-content:center;isolation:isolate}
  .edition .intro h1{font-size:clamp(38px,${scale}vw,220px);line-height:.98;font-weight:var(--weight);letter-spacing:-.068em}
  .edition h1 span{display:block}
  .edition .intro p{font-size:clamp(16px,1.35vw,25px);max-width:46ch;line-height:1.35}
  .edition .role{font-weight:500;letter-spacing:-.02em}
  .edition .heroArt{margin:0;max-width:none}
  .edition .intro canvas{position:absolute;inset:0 -4vw;width:100vw;height:100%;z-index:-1;pointer-events:none}
  .edition .detail{display:grid;grid-template-columns:1fr 2.2fr;gap:2vw}
  .edition .detail p{font:400 clamp(22px,3vw,58px)/1.16 var(--title);letter-spacing:-.04em}
  .edition h2{font-size:17px;font-weight:500}
  .edition .work{gap:4vw}
  .edition article{min-width:0}
  .edition article img{aspect-ratio:1.24;object-fit:cover;transition:scale .45s}
  .edition article:hover img{scale:1.012}
  .edition .contact a{letter-spacing:-.055em}
  .edition .bioPanel{display:flex;align-items:center;gap:6vw;padding:9vw 3vw;justify-content:center}
  .edition .bioPanel p{font:400 clamp(25px,3.8vw,70px)/1.15 var(--title);margin:0;max-width:31ch;letter-spacing:-.04em}
  .edition .bioPanel img{width:26%;border-radius:var(--radius)}
  .edition .reel{position:relative;margin:0 0 5vw;background:#181818;overflow:hidden;border-radius:var(--radius);aspect-ratio:16/8}
  .edition .reel video{width:100%;height:100%;object-fit:contain}
  .edition .reel figcaption{position:absolute;inset:0;display:grid;place-items:center;color:white;font:500 clamp(20px,5vw,120px)/1 var(--title);letter-spacing:-.055em;background:#0003}
  .edition .reel img{position:absolute;inset:0;object-fit:cover;height:100%;margin:0}
  @media(prefers-reduced-motion:no-preference){
    .edition:not(.none) .reel img{animation:drift 9s ease-in-out infinite alternate}
    .edition:not(.none) .reel img+img{animation:cut 8s ease-in-out infinite alternate}
    @keyframes drift{to{scale:1.18;transform:rotate(-4deg)}}
    @keyframes cut{0%,30%{opacity:0;scale:1.09}65%,100%{opacity:1;scale:1.24}}
    .edition:not(.none) h1 span{animation:rise .75s cubic-bezier(.15,.7,.25,1) backwards}
    .edition h1 span+span{animation-delay:.1s}
    @keyframes rise{from{opacity:0;translate:0 22px}}
  }
  `
  const designs = {
    motion: `
      .motion{font-family:var(--title)}
      .motion header{min-height:68px}
      .motion header,.motion .role,.motion .intro h1,.motion .projects h2{text-transform:uppercase}
      .motion header strong,.motion header a,.motion .role{font:600 13px/1.3 var(--title);letter-spacing:-.02em}
      .motion header strong:before{content:'</';color:var(--accent)}
      .motion header strong:after{content:'>';color:var(--accent)}
      .motion .intro{min-height:calc(100svh - 68px);text-align:center;padding:22vh 0}
      .motion .intro h1{font-size:clamp(22px,${scale / 2}vw,68px);letter-spacing:-.05em;line-height:1.09}
      .motion .role{color:var(--accent);margin-bottom:14px}
      .motion .intro p{margin:14px auto 0;font:400 clamp(12px,1.03vw,18px)/1.4 var(--title);max-width:70ch}
      .motion .intro p:after{content:'▮';color:var(--accent)}
      .motion .echo{position:absolute;inset:0 -4vw;display:flex;flex-direction:column;justify-content:space-between;overflow:hidden;pointer-events:none;z-index:-2;color:color-mix(in srgb,var(--ink) 8%,var(--paper));font:800 min(21vw,31svh)/.85 Arial,sans-serif;letter-spacing:-.085em;text-transform:uppercase;white-space:nowrap}
      .motion .echo span+span{align-self:flex-end}
      .motion .intro .heroArt{width:64px;border-radius:50%;margin:0 auto 15px;filter:grayscale(1)}
      .motion .work article:nth-child(even){margin-top:8vw}
      .motion .contact a{color:var(--accent)}
    `,
    portrait: `
      .portrait header strong{text-transform:lowercase}
      .portrait nav a:last-child{padding:10px 20px;background:var(--ink);color:var(--paper);border-radius:100px}
      .portrait .intro{text-align:center;padding:8vh 0 10vh}
      .portrait .intro h1 span:first-child{margin-right:15%}
      .portrait .intro h1 span+span{margin-left:17%}
      .portrait .intro h1 span em{font-family:Georgia,serif;font-weight:400}
      .portrait .face{position:absolute;inset:7% auto auto 50%;width:30%;height:64%;transform:translateX(-50%);z-index:-1;overflow:hidden;mask-image:linear-gradient(transparent,#000 15% 80%,transparent)}
      .portrait .intro:has(.face) .editionCopy{display:flex;flex-direction:column;justify-content:center;min-height:calc(86svh - 84px)}
      .portrait .intro:has(.face) .role{margin:0 auto auto}
      .portrait .intro:has(.face) h1{display:flex;align-items:center;justify-content:space-between;font-size:clamp(34px,${scale * 0.68}vw,112px);text-align:left}
      .portrait .intro:has(.face) h1 span{margin:0;max-width:34%;text-wrap:balance}
      .portrait .intro:has(.face) h1 span+span{text-align:right}
      .portrait .intro:has(.face) p{margin:auto auto 0;padding-top:4vh;background:var(--paper)}
      .portrait .face img,.portrait .face canvas{display:block;position:absolute;inset:0;width:100%;height:100%;margin:0;object-fit:cover}
      .portrait .face img{filter:grayscale(1) blur(4px);opacity:.28;z-index:-2}
      .portrait.none .face img{filter:grayscale(1);opacity:.45}
      .portrait .face canvas{clip-path:inset(12% 0);opacity:.78}
      .portrait .intro p{margin:8vh auto 0;max-width:38ch;text-wrap:pretty}
      .portrait .role{margin-bottom:6vh}
      .portrait .work{display:block}
      .portrait .work article{padding:5vw 0;border-top:1px solid #80808050;display:grid;align-items:center;grid-template-columns:1fr 2fr;column-gap:5vw}
      .portrait article h3{font-size:clamp(40px,7vw,144px);font-weight:400;line-height:1}
      .portrait article img{grid-row:span 4;aspect-ratio:1.15;margin:0}
      .portrait article:nth-child(even){direction:rtl}
      .portrait article>*{direction:ltr}
      .portrait article:before{content:'0' attr(data-number);font-size:clamp(26px,4vw,86px);color:transparent;-webkit-text-stroke:1px color-mix(in srgb,currentColor 32%,var(--ink) 30%);grid-column:2;grid-row:1}
      .portrait article img{grid-row:1/5;grid-column:1}
    `,
    product: `
      .product header strong{max-width:9ch;word-spacing:8ch;font-size:clamp(19px,2vw,40px);text-transform:uppercase;line-height:1.04}
      .product nav,.product .role{font:700 clamp(11px,.94vw,16px)/1.3 var(--title);letter-spacing:.045em;text-transform:uppercase}
      .product .intro h1{text-transform:uppercase;letter-spacing:-.05em;line-height:.99}
      .product .intro canvas{filter:blur(2px);opacity:.94}
      .product .inkHint{position:absolute;bottom:5vh;left:50%;transform:translateX(-50%);white-space:nowrap;font-size:12px;font-weight:600}
      @media(max-width:850px),(prefers-reduced-motion:reduce){.product .inkHint{display:none}}
      .product .inkSwitch[aria-pressed=false]+.inkHint{display:none}
      .product .intro h1 span{text-align:left}
      .product .intro h1 span+span{text-align:right}
      .product .role{position:absolute;bottom:5vh;left:0;max-width:33%;margin:0}
      .product .inkSwitch{position:absolute;right:0;bottom:5vh;background:none;border:1px solid currentColor;color:inherit;padding:9px 16px;font:600 13px var(--title);border-radius:30px;cursor:pointer}
      .product .inkSwitch:before{content:'';display:inline-block;background:var(--ink);width:10px;height:10px;border-radius:50%;margin-right:8px}
      .product .inkSwitch[aria-pressed=false]:before{background:transparent;outline:1px solid currentColor}
      .product .intro{padding-bottom:14vh}
      .product .bioPanel{text-transform:uppercase}
      .product .work img{border-radius:max(var(--radius),10px)}
      .product h3{text-transform:uppercase;font-size:clamp(25px,3vw,50px)}
    `,
  }
  return (
    base +
    designs[theme.edition] +
    `
    @media(max-width:680px){
      .edition header{min-height:68px;padding:12px 0}
      .edition header strong{font-size:16px;max-width:42%}
      .edition nav{font-size:12px;gap:12px}
      .edition .intro{min-height:calc(90svh - 68px)}
      .edition .intro h1{font-size:clamp(32px,11vw,74px)}
      .motion .intro h1{font-size:clamp(21px,6.6vw,40px)}
      .motion .echo{font-size:29vw}
      .portrait .face{position:relative;inset:auto;transform:none;width:min(78vw,40svh);height:min(78vw,40svh);margin:0 auto 18px}
      .portrait .intro:has(.face) .editionCopy{min-height:0}
      .portrait .intro:has(.face) .role{margin:0 auto 16px}
      .portrait .intro:has(.face) h1{display:block;text-align:center;font-size:11vw}
      .portrait .intro:has(.face) h1 span,.portrait .intro:has(.face) h1 span+span{max-width:none;text-align:center}
      .portrait .intro h1 span{margin-inline:0!important}
      .edition .bioPanel{flex-direction:column;align-items:start}
      .edition .bioPanel img{width:46%}
      .edition .detail,.edition .work,.portrait .work article{display:block}
      .portrait article img{margin:16px 0}
      .edition article+article{margin-top:40px}
      .edition .reel{aspect-ratio:1.4}
    }
    @media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}.edition article:hover img{scale:1}}
  `
  )
}
