import { link } from './model.mjs'
import { editionStyles } from './editions.mjs'
import { hasScene, layoutCSS, measuredIntro, visualOrder } from './layout.mjs'
import { cleanTemplateEdits, templateParts } from './template-model.mjs'

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export function escape(text) {
  return String(text ?? '').replace(/[&<>"']/g, (char) => entities[char])
}

const type = {
  sans: 'Arial, sans-serif',
  serif: 'Georgia, serif',
  mono: 'Consolas, monospace',
}
function templateStyles(edits) {
  const rules = []
  for (const [id, style] of Object.entries(cleanTemplateEdits(edits))) {
    const selector = templateParts[id].selector
    const declarations = []
    const set = (key, value) => declarations.push(key + ':' + value + '!important')
    if (style.font) set('font-family', type[style.font])
    if (style.size) set('font-size', style.size + 'px')
    if (style.weight) set('font-weight', style.weight)
    if (style.lineHeight) set('line-height', style.lineHeight)
    if (style.tracking !== undefined) set('letter-spacing', style.tracking + 'px')
    if (style.align) {
      set('text-align', style.align)
      set('margin-inline', { left: '0 auto', center: 'auto', right: 'auto 0' }[style.align])
    }
    if (style.color) set('color', style.color)
    if (style.background) set('background-color', style.background)
    if (style.opacity !== undefined) set('opacity', style.opacity / 100)
    if (style.scale !== undefined) set('scale', style.scale + '%')
    if (style.rotate !== undefined) set('rotate', style.rotate + 'deg')
    if (style.borderColor) set('border-color', style.borderColor)
    if (style.borderWidth !== undefined) set('border-style', 'solid')
    for (const [property, css] of Object.entries({
      padding: 'padding-block',
      paddingInline: 'padding-inline',
      marginTop: 'margin-top',
      marginBottom: 'margin-bottom',
      radius: 'border-radius',
      borderWidth: 'border-width',
      gap: 'gap',
    })) {
      if (style[property] !== undefined) set(css, style[property] + 'px')
    }
    if (style.width) {
      set('width', style.width + '%')
      set('max-width', '100%')
    }
    if (style.height) {
      set('height', style.height + 'px')
      set('min-height', '0')
      if (!/^(photo[12]|portrait)$/.test(id)) set('overflow', 'auto')
    }
    // Links in the contact section are inline by default, so the browser
    // ignores dimensions and vertical margins until they generate a box.
    if (
      (id === 'email' || id === 'profile') &&
      (style.width ||
        style.height ||
        style.marginTop !== undefined ||
        style.marginBottom !== undefined ||
        style.scale !== undefined ||
        style.rotate !== undefined ||
        style.align)
    )
      set('display', 'inline-block')
    if (style.flow === 'grid') {
      set('display', 'grid')
      set('grid-template-columns', 'repeat(' + (style.columns || 2) + ',minmax(0,1fr))')
    } else if (style.flow) {
      set('display', 'flex')
      set('flex-direction', style.flow === 'row' ? 'row' : 'column')
      set('flex-wrap', style.flow === 'row' ? 'wrap' : 'nowrap')
      set('align-items', 'stretch')
      set('justify-content', 'flex-start')
    } else if (style.gap !== undefined && id !== 'header' && id !== 'footer') {
      // Block sections need a layout context for gaps. Keep the template's
      // grid columns on wide screens and its single-column phone layout.
      set('display', 'grid')
      rules.push('@media(max-width:680px){' + selector + '{grid-template-columns:minmax(0,1fr)!important}}')
    }
    const fit = []
    if (style.fit) fit.push('object-fit:' + style.fit + '!important')
    if (style.position) fit.push('object-position:' + style.position + '!important')
    if (fit.length) {
      declarations.push(...fit)
      if (id === 'portrait') rules.push(selector + ' img{' + fit.join(';') + '}')
    }
    if (declarations.length) rules.push(selector + '{' + declarations.join(';') + '}')
    if (id === 'cards' && (style.flow || style.gap !== undefined))
      rules.push(selector + ' > article+article{margin-top:0}')
  }
  return rules.join('\n')
}
export function stylesheet(theme, project) {
  return (
    `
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
  }` +
    (project?.layout?.length ? layoutCSS(project) : '') +
    (project && hasScene(project) ? sceneCSS : '') +
    (theme.edition ? editionStyles(theme) : '') +
    (project?.templateEdits ? templateStyles(project.templateEdits) : '')
  )
}

const sceneCSS = `
  .scene{max-width:none;padding:0 2.2vw;position:relative;isolation:isolate}
  .scene::before{content:"";position:absolute;inset:0 0 auto;height:100svh;z-index:-1;
    background:radial-gradient(circle,color-mix(in srgb,currentColor 14%,transparent) 1px,transparent 1px) 0 0/24px 24px;
    mask-image:radial-gradient(ellipse at center,black,transparent 93%)}
  .scene header,.scene nav{display:flex;align-items:center;gap:16px;flex-wrap:wrap;font:600 13px/1.3 Consolas,monospace}
  .scene header{min-height:72px;padding:20px 0}
  .scene header a{text-decoration:none}
  .scene header a:hover,.scene .timeline a:hover{text-decoration:underline}
  .scene .intro{padding:0;position:relative;min-height:max(580px,calc(100svh - 150px));display:flex;align-items:flex-start}
  .scene .lead{position:relative;z-index:2;margin:7.5vh 0 32px;width:25vw;max-width:440px}
  .scene .lead h1{font-size:clamp(23px,2.1vw,38px);font-weight:550;letter-spacing:-.034em;line-height:1.15}
  .scene .lead p{font-size:clamp(15px,1.1vw,20px);line-height:1.45;margin-top:16px;text-wrap:pretty}
  .scene .lead a{display:inline-block;margin-top:22px;border-radius:30px;text-decoration:none;padding:11px 20px;
    font:600 14px/1.3 Arial,sans-serif;background:var(--ink);color:var(--paper)}
  .scene .room{position:absolute;inset:0 0 0 11%;pointer-events:none;overflow:hidden}
  .scene .room::before{content:"";position:absolute;inset:-1px;
    background:linear-gradient(90deg,currentColor .7px,transparent .7px) 50% 50%/9% 100%,
      linear-gradient(0deg,currentColor .7px,transparent .7px) 50% 50%/100% 14%;
    opacity:.18;mask-image:radial-gradient(ellipse,black,transparent 75%)}
  .scene .room canvas{width:100%;height:100%;position:absolute;inset:0;pointer-events:auto}
  .scene .timeline{border-top:1px solid color-mix(in srgb,currentColor 30%,transparent);
    display:flex;flex-wrap:wrap;justify-content:space-between;gap:16px;padding:15px 0 27px}
  .scene .timeline a{text-decoration:none;font:600 13px/1.45 Consolas,monospace}
  .scene .timeline a::before{content:"";display:block;width:8px;height:8px;border-radius:50%;
    background:var(--ink);margin:-20px 0 10px}
  .scene .detail,.scene .projects,.scene .contact{padding:6vw 3vw;min-height:38vh}
  @media(max-width:820px){
    .scene{padding:0 5vw}
    .scene .intro{display:flex;flex-direction:column;min-height:0}
    .scene .lead{margin:24px 0 12px;width:100%;max-width:100%}
    .scene .room{position:relative;inset:auto;width:100%;height:min(78vw,470px)}
    .scene .timeline a::before{display:none}
    .scene .timeline{gap:12px}
    .scene header{min-height:0;padding:16px 0}
  }`

export function markup(project, preview = false) {
  const { fields: f, theme: t, layout = [] } = project
  const scene = hasScene(project)
  const mapped = layout.length && !scene
  const arranged = (parts) => {
    const keys = Object.keys(parts).filter((k) => parts[k])
    return (mapped ? visualOrder(layout, keys) : keys).map((k) => parts[k]).join('')
  }
  const source = (field) => {
    const element = layout.find((el) => el.field === field)
    return element ? ' data-source="' + escape(element.id) + '"' : ''
  }
  const edits = project.templateEdits || {}
  const show = (key) => !edits[key]?.hidden
  const caption = (key) => escape(edits[key]?.text || templateParts[key].copy)
  const value = (key) => escape(f[key]?.trim())
  const name = value('name') || (preview ? 'Your name' : '')
  const role = value('role') || (preview ? 'Your target role' : '')
  const headline = value('headline') || (preview ? 'What would you like to be known for?' : '')
  const bio =
    value('bio') ||
    (preview ? 'Introduce yourself in a sentence or two. Include the kind of work you want to do next.' : '')
  const picture = (key, alt, style = '') =>
    show(key) && f[key] ? `<img${source(key)} class="${style}" alt="${alt}" src="${escape(f[key])}">` : ''
  const portrait = picture('portrait', name, t.motion === 'webgl' ? '' : 'heroArt')
  const art =
    (portrait && t.motion === 'webgl'
      ? '<figure class="heroArt hologram">' + portrait + '</figure>'
      : portrait) ||
    (show('portrait') && ['webgl', 'ambient'].includes(t.motion)
      ? `<canvas${source('portrait')} class="heroArt" aria-hidden="true" width="640" height="640" data-mode="${t.motion}" data-color="${t.accent}"></canvas>`
      : '')
  const contact =
    show('email') && value('email')
      ? `<a${source('email')} href="mailto:${encodeURIComponent(f.email.trim())}">${value('email')}</a>`
      : ''
  const anchor = (key, part = key) =>
    show(part) && link(f[key])
      ? `<a${source(key)} target="_blank" rel="noopener noreferrer" href="${escape(link(f[key]))}">${caption(part)} ↗</a>`
      : ''
  const card = (n) =>
    ['photo', 'title', 'body']
      .map((prefix) => prefix + n)
      .find((key) => layout.some((el) => el.field === key)) || 'title' + n
  const projects =
    show('cards') &&
    (mapped ? visualOrder(layout, [card(1), card(2)]).map((key) => key.at(-1)) : [1, 2])
      .map((n) => {
        if (!show('project' + n)) return ''
        const title = show('title' + n) && value('title' + n)
        const description = show('body' + n) && value('body' + n)
        const content = arranged({
          ['photo' + n]: picture('photo' + n, value('alt' + n)),
          ['title' + n]: title && `<h3${source('title' + n)}>${title}</h3>`,
          ['body' + n]: description && `<p${source('body' + n)}>${description}</p>`,
          ['link' + n]: anchor('link' + n),
        })
        return content ? `<article data-number="${n}">${content}</article>` : ''
      })
      .join('')
  const heading = (key) => (show(key) ? `<h2>${caption(key)}</h2>` : '')
  const detail = (key) =>
    show(key + 'Block') &&
    show(key) &&
    value(key) &&
    `<section class="detail ${key}">${heading(key + 'Heading')}<p${source(key)}>${value(key)}</p></section>`
  const summary = show('bio') && bio ? `<p${source('bio')}>${bio}</p>` : ''
  const label =
    show('role') && role && role !== headline ? `<span class="role"${source('role')}>${role}</span>` : ''
  const title = show('headline') ? `<h1${source('headline')}>${headline}</h1>` : ''
  const lead = label + title
  const intro = (content) => show('intro') && content && `<section class="intro">${content}</section>`
  const leadContent = lead + (t.layout === 'grid' ? '' : summary)
  const projectHeading = show('section')
    ? `<h2${source('section')}>${value('section') || 'Selected work'}</h2>`
    : ''
  const contacts = arranged({ email: contact, profile: anchor('profile') })
  const blocks = {
    intro: intro(
      (show('introCopy') && leadContent ? `<div>${leadContent}</div>` : '') +
        (t.layout === 'grid' ? summary : '') +
        art,
    ),
    projects:
      show('projects') &&
      projects &&
      `<section class="projects">${projectHeading}<div class="work">${projects}</div></section>`,
    skills: detail('skills'),
    education: detail('education'),
    experience: detail('experience'),
    contact:
      show('contactBlock') &&
      contacts &&
      `<section class="contact">${heading('contactHeading')}${contacts}</section>`,
  }
  const headerName = show('name') ? `<strong${source('name')}>${name}</strong>` : ''
  const contactLink =
    show('headerContact') && blocks.contact ? `<a href="#contact">${caption('headerContact')}</a>` : ''
  const nav = scene ? anchor('profile', 'headerProfile') + contactLink : contactLink
  const header =
    show('header') && (headerName || nav)
      ? `<header>${headerName}${scene && nav ? '<nav>' + nav + '</nav>' : nav}</header>`
      : ''
  const footerName = show('footerName') ? `<span>${name}</span>` : ''
  const sections = () =>
    t.order
      .map((key) => (blocks[key] ? blocks[key].replace('<section ', '<section id="' + key + '" ') : ''))
      .join('')
  if (t.edition && !layout.length) {
    const motion = t.edition === 'motion'
    const portraitDesign = t.edition === 'portrait'
    const ink = t.edition === 'product'
    const words = headline.split(/\s+/)
    const split = words.includes('&amp;') ? words.indexOf('&amp;') : Math.ceil(words.length / 2)
    const lines = motion ? [headline] : [words.slice(0, split).join(' '), words.slice(split).join(' ')]
    const sized = headline.length > 38 && !motion ? ' style="font-size:clamp(28px,6vw,105px)"' : ''
    const statement = show('headline')
      ? '<h1' +
        sized +
        '>' +
        lines
          .filter(Boolean)
          .map((line) => '<span>' + line.replace(/^&amp; /, '<em>&amp;</em> ') + '</span>')
          .join('') +
        '</h1>'
      : ''
    const canvas = (mode) =>
      '<canvas data-mode="' + mode + '" data-color="' + t.accent + '" aria-hidden="true"></canvas>'
    const photo = picture('portrait', name, 'heroArt')
    const face =
      portraitDesign && photo
        ? '<figure class="face heroArt">' +
          photo +
          (t.motion === 'none' ? '' : canvas('portrait')) +
          '</figure>'
        : ''
    const names = name.split(/\s+/)
    const echo =
      motion && headerName
        ? '<div class="echo" aria-hidden="true"><span>' +
          names[0] +
          '</span><span>' +
          (names.slice(1).join(' ') || names[0]) +
          '</span></div>'
        : ''
    const artwork = show('portrait') && t.motion !== 'none'
    const toggle =
      ink && artwork
        ? '<button class="inkSwitch" type="button" aria-pressed="true">Motion</button><span class="inkHint">Move to stir the ink. Tap to add a drop.</span>'
        : ''
    const introText = show('introCopy')
      ? '<div class="editionCopy">' + label + statement + (ink ? '' : summary) + '</div>'
      : ''
    const background = face || (!portraitDesign && artwork ? canvas(t.edition) : '')
    const biography =
      ink && (photo || (show('introCopy') && summary))
        ? '<div class="bioPanel" id="about">' + photo + (show('introCopy') ? summary : '') + '</div>'
        : ''
    blocks.intro =
      show('intro') && intro(echo + background + (motion ? photo : '') + introText + toggle) + biography
    let reel = ''
    if (show('reel') && project.reel) {
      const src = project.reelURL || '/studio/video/' + project.generation + '/' + project.reel
      reel =
        '<figure class="reel"><video controls playsinline preload="metadata" src="' +
        escape(src) +
        '"></video></figure>'
    } else if (show('reel') && motion && f.photo1 && show('photo1') && show('project1') && show('cards')) {
      const second = show('project2') ? picture('photo2', '') : ''
      reel =
        '<figure class="reel">' +
        picture('photo1', '') +
        second +
        '<figcaption>' +
        escape(edits.reel?.text || 'Motion studies') +
        '</figcaption></figure>'
    }
    if (show('projects') && reel)
      blocks.projects =
        '<section class="projects">' +
        projectHeading +
        reel +
        '<div class="work">' +
        projects +
        '</div></section>'
    const navigation =
      (blocks.projects ? '<a href="#projects">Work</a>' : '') +
      (biography && show('intro') ? '<a href="#about">About</a>' : '') +
      contactLink
    const top = show('header') ? '<header>' + headerName + '<nav>' + navigation + '</nav></header>' : ''
    const bottom = show('footer')
      ? '<footer>' +
        footerName +
        (blocks.intro && show('back') ? '<a href="#intro">' + caption('back') + '</a>' : '') +
        '</footer>'
      : ''
    return '<main class="edition ' + t.edition + ' ' + t.motion + '">' + top + sections() + bottom + '</main>'
  }
  if (scene) {
    const links = t.order.filter((key) => key !== 'intro' && blocks[key])
    const labels = {
      projects: 'Projects',
      skills: 'Skills',
      experience: 'Experience',
      education: 'Education',
      contact: 'Contact',
    }
    const timeline = links.map((key) => `<a href="#${key}">${labels[key]}</a>`).join('')
    const target = links.find((key) => key !== 'contact') || links[0]
    const jump = target
      ? `<a href="#${target}">${target === 'contact' ? 'Get in touch' : 'View ' + labels[target].toLowerCase()} ↓</a>`
      : ''
    const room = show('portrait')
      ? `<div class="room"><canvas${source('portrait')} data-portrait data-name="${name}" data-color="${t.accent}" data-ink="${t.ink}" data-photo="${value('portrait')}" aria-label="Animated portrait of ${name}"></canvas></div>`
      : ''
    blocks.intro =
      show('intro') &&
      ((show('introCopy') && (lead || summary)) || room) &&
      `<section class="intro">${show('introCopy') ? `<div class="lead">${lead}${summary}${jump}</div>` : ''}${room}</section><nav class="timeline" aria-label="Portfolio sections"><a href="#intro">Intro</a>${timeline}</nav>`
    const back = blocks.intro && show('back') ? `<a href="#intro">${caption('back')}</a>` : ''
    const footer = show('footer') && (footerName || back) ? `<footer>${footerName}${back}</footer>` : ''
    return `<main class="scene" style="--ink:${t.ink};--paper:${t.background}">${header}${sections()}${footer}</main>`
  }
  if (measuredIntro(project)) {
    const content = arranged({ role: label, headline: title, bio: summary, portrait: art })
    blocks.intro = show('intro') && content && `<section class="intro measured">${content}</section>`
  }
  const footerContent = footerName + (mapped ? '' : anchor('profile', 'footerProfile'))
  const footer = show('footer') && footerContent ? `<footer>${footerContent}</footer>` : ''
  return `<main class="${layout.length ? 'mapped ' : ''}${t.layout} ${t.align} ${t.motion}">${header}${sections()}${footer}</main>`
}

export function renderPage(project, script = '') {
  const role =
    project.templateEdits?.role?.hidden ||
    project.templateEdits?.intro?.hidden ||
    project.templateEdits?.introCopy?.hidden
      ? ''
      : project.fields.role
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape([project.fields.name, role].filter(Boolean).join(' | '))}</title><style>${stylesheet(project.theme, project)}</style></head><body>${markup(project)}${script ? '<script>' + script + '</script>' : ''}</body></html>`
}
