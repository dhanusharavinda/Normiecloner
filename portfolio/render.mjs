import { link } from './model.mjs'

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export function escape(text) {
  return String(text ?? '').replace(/[&<>"']/g, (char) => entities[char])
}

const type = {
  sans: 'Arial, sans-serif',
  serif: 'Georgia, serif',
  mono: 'Consolas, monospace',
}
export function stylesheet(theme) {
  return `
  *{box-sizing:border-box}
  :root{--accent:${theme.accent};--radius:${theme.radius}px;--title:${type[theme.font]};--weight:${theme.weight}}
  body{margin:0;color:${theme.ink};background:${theme.background};font:17px/1.52 Arial,sans-serif;overflow-wrap:anywhere}
  main{max-width:1480px;margin:auto;padding:0 6vw}
  header,footer{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:26px 0}
  header strong{font:700 1.35em var(--title);letter-spacing:-.04em}
  a{color:inherit;text-underline-offset:5px;text-decoration-color:var(--accent);text-decoration-thickness:2px}
  a:hover{text-decoration-color:currentColor}
  h1,h2,h3,p{margin:0;white-space:pre-line}
  h1,h3{font-family:var(--title);font-weight:var(--weight);letter-spacing:${theme.font === 'mono' ? '-.035em' : '-.052em'};line-height:1.04;text-wrap:balance}
  h1{font-size:clamp(38px,${theme.headingScale}vw,138px)}
  h2{font-size:16px;line-height:1.4;margin-bottom:28px}
  h3{font-size:clamp(28px,3.8vw,56px);margin:0 0 16px}
  p{max-width:60ch}
  section{padding:5vw 0;text-align:${theme.align};border-top:1px solid color-mix(in srgb,currentColor 22%,transparent)}
  .intro{padding-block:5vw 8vw;border:0}
  .intro p{font-size:clamp(17px,1.8vw,26px);max-width:46ch;margin-top:24px}
  .role{font-size:15px;font-weight:600;display:block;margin-bottom:22px}
  .heroArt{width:100%;max-width:620px;display:block;align-self:center;justify-self:center}
  canvas.heroArt{aspect-ratio:1}
  .hologram{position:relative;isolation:isolate;aspect-ratio:1;margin:0;display:grid;place-items:center;
    background:radial-gradient(closest-side,color-mix(in srgb,var(--accent) 26%,transparent),transparent)}
  .hologram img,.hologram::after{width:80%;height:84%;clip-path:polygon(24% 0,85% 4%,100% 34%,89% 79%,60% 100%,12% 86%,0 40%)}
  .hologram img{margin:0;object-fit:cover;border-radius:0;filter:saturate(.55) contrast(1.12)}
  .hologram::before{content:'';position:absolute;inset:10%;border:1px solid var(--accent);border-radius:46% 54% 40% 60%;transform:rotate(-18deg);pointer-events:none;z-index:-1}
  .hologram::after{content:'';position:absolute;inset:8% 10%;pointer-events:none;mix-blend-mode:screen;
    background:repeating-linear-gradient(0deg,transparent 0 3px,#3edaff36 4px 5px,transparent 6px),
      linear-gradient(132deg,#58fbe75c,transparent 40%,#ce8aff67 76%,#7dfaee75)}
  img{display:block;width:100%;border-radius:var(--radius);height:auto;margin-bottom:24px}
  .split .intro:has(.heroArt){display:grid;grid-template-columns:1.15fr 1fr;gap:4vw;align-items:center}
  .stack .heroArt{margin:28px auto 0;max-width:480px}
  .grid .intro{display:grid;grid-template-columns:1.7fr 1fr;align-items:end;gap:4vw}
  .grid .heroArt{grid-column:1/-1;margin:auto;max-width:420px}
  .grid .detail{display:grid;grid-template-columns:1fr 2fr}
  .work{display:grid;grid-template-columns:repeat(${theme.columns},minmax(0,1fr));gap:4vw}
  .work article:only-child{grid-column:1/-1}
  article a{display:inline-block;margin-top:16px}
  .center p{margin-inline:auto}
  .center footer,.center header{justify-content:center;gap:24px}
  .skills p{font:var(--weight) clamp(24px,3.8vw,48px)/1.22 var(--title);letter-spacing:-.025em}
  .detail p{font-size:clamp(17px,2vw,24px)}
  .contact a{font:var(--weight) clamp(23px,3.6vw,52px)/1.4 var(--title);margin-inline-end:18px}
  @media(max-width:680px){
    main{padding:0 5.5vw}
    .split .intro:has(.heroArt),.grid .intro,.grid .detail,.work{display:block}
    .intro,section{padding-block:36px}
    .heroArt{margin:20px auto 0;max-width:340px}
    h1{font-size:clamp(36px,10.8vw,62px)}
    article+article{margin-top:42px}
  }
  @media(prefers-reduced-motion:no-preference){
    .reveal section{animation:appear .6s ease-out backwards}
    .hologram::after{animation:shimmer 7s ease-in-out infinite alternate}
    @keyframes shimmer{from{opacity:.55}to{opacity:1}}
    .reveal section:nth-child(n+3){animation-delay:.15s}
    @keyframes appear{from{opacity:0;transform:translateY(15px)}}
  }`
}

export function markup({ fields: f, theme: t }, preview = false) {
  const value = (key) => escape(f[key]?.trim())
  const name = value('name') || (preview ? 'Your name' : '')
  const role = value('role') || (preview ? 'Your target role' : '')
  const headline = value('headline') || (preview ? 'What would you like to be known for?' : '')
  const bio =
    value('bio') ||
    (preview ? 'Introduce yourself in a sentence or two. Include the kind of work you want to do next.' : '')
  const picture = (key, alt, style = '') =>
    f[key] ? `<img class="${style}" alt="${alt}" src="${escape(f[key])}">` : ''
  const portrait = picture('portrait', name, t.motion === 'webgl' ? '' : 'heroArt')
  const art =
    (portrait && t.motion === 'webgl' ? '<figure class="heroArt hologram">' + portrait + '</figure>' : portrait) ||
    (['webgl', 'ambient'].includes(t.motion)
      ? `<canvas class="heroArt" aria-hidden="true" width="640" height="640" data-mode="${t.motion}" data-color="${t.accent}"></canvas>`
      : '')
  const contact = value('email')
    ? `<a href="mailto:${encodeURIComponent(f.email.trim())}">${value('email')}</a>`
    : ''
  const anchor = (key, label) =>
    link(f[key])
      ? `<a target="_blank" rel="noopener noreferrer" href="${escape(link(f[key]))}">${label} ↗</a>`
      : ''
  const projects = [1, 2]
    .map((n) => {
      const title = value('title' + n)
      const description = value('body' + n)
      const image = picture('photo' + n, value('alt' + n))
      const url = anchor('link' + n, 'View project')
      if (!title && !description && !image && !url) return ''
      return `<article data-number="${n}">${image}<h3>${title}</h3><p>${description}</p>${url}</article>`
    })
    .join('')
  const detail = (key, title) =>
    value(key) && `<section class="detail ${key}"><h2>${title}</h2><p>${value(key)}</p></section>`
  const summary = bio ? `<p>${bio}</p>` : ''
  const blocks = {
    intro: `<section class="intro"><div><span class="role">${role}</span><h1>${headline}</h1>${t.layout === 'grid' ? '' : summary}</div>${t.layout === 'grid' ? summary : ''}${art}</section>`,
    projects:
      projects &&
      `<section class="projects"><h2>${value('section') || 'Selected work'}</h2><div class="work">${projects}</div></section>`,
    skills: detail('skills', 'Skills'),
    education: detail('education', 'Education'),
    experience: detail('experience', 'Experience'),
    contact:
      (contact || link(f.profile)) &&
      `<section class="contact"><h2>Get in touch</h2>${contact}${anchor('profile', 'Profile')}</section>`,
  }
  return `<main class="${t.layout} ${t.align} ${t.motion}"><header><strong>${name}</strong>${contact ? ' <a href="#contact">Contact</a>' : ''}</header>${t.order.map((key) => blocks[key]?.replace('<section ', '<section id="' + key + '" ') || '').join('')}<footer>${name}${anchor('profile', 'Profile')}</footer></main>`
}

export function renderPage(project, script = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape([project.fields.name, project.fields.role].filter(Boolean).join(' | '))}</title><style>${stylesheet(project.theme)}</style></head><body>${markup(project)}${script ? '<script>' + script + '</script>' : ''}</body></html>`
}
