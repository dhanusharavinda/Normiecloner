// Normalization happens once, against measured text from a Normie archive.
// Match labels rather than analysis indexes, which can move as a page animates.
// Mobile-only alternatives use the same constrained structural paths as the analyzer.
function path(base, ...segments) {
  return (
    base +
    segments
      .map((part) => {
        const [tag, n] = typeof part === 'number' ? ['div', part] : part.split(':')
        return '>' + tag + ':nth-of-type(' + n + ')'
      })
      .join('')
  )
}

function planner(source) {
  const elements = [],
    bindings = {},
    formats = {},
    edits = {}
  const seen = new Set()
  const pending = []
  const fail = () => {
    throw Error('This capture changed. Check its text slots before listing the template.')
  }
  function put(element, field, value, format) {
    if (!element || !['text', 'link'].includes(element.kind) || !element.selector || seen.has(element.id))
      fail()
    const { id } = element
    seen.add(id)
    // The form uses these labels for its optional copy fields. Keep foreign
    // attribution and stale phone numbers out of the editor defaults.
    elements.push({ ...element, text: field ? element.text : value })
    if (field) bindings[id] = field
    else edits[id] = value
    if (format) formats[id] = format
    return element.selector
  }
  function existing(label, field, value, format) {
    const element = source.find(
      (e) =>
        !seen.has(e.id) &&
        ['text', 'link'].includes(e.kind) &&
        (typeof label === 'function' ? label(e) : label.test(e.text)),
    )
    return put(element, field, value, format)
  }
  function additional(selector, label, field, value, format) {
    const found = source.find((e) => e.selector === selector)
    if (found) return put(found, field, value, format)
    const tag = selector.split('>').at(-1).split(':')[0]
    pending.push({
      element: { tag, selector, kind: tag === 'a' ? 'link' : 'text', text: label, section: 'content' },
      field,
      value,
      format,
    })
  }
  function result(fields) {
    // The editor and saved projects both use e1 through e100. Keep measured
    // IDs stable, then use free IDs for the extra responsive layout copies.
    const available = Array.from({ length: 100 }, (_, i) => 'e' + (((i + source.length) % 100) + 1)).filter(
      (id) => !seen.has(id),
    )
    for (const { element, field, value, format } of pending) {
      const id = available.shift()
      if (!id) fail()
      put({ ...element, id }, field, value, format)
    }
    return { fields, elements, bindings, edits, formats }
  }
  return {
    result,
    bind: (label, field, format) => existing(label, field, null, format),
    edit: (label, copy) => existing(label, null, copy),
    mirror: (selector, field, format) => additional(selector, field, field, null, format),
    extra: (selector, copy) => additional(selector, copy, null, copy),
  }
}

function patrick(source) {
  const { result, bind, edit, mirror, extra } = planner(source)
  bind(/^patrick tischendorf/i, 'name', 'profileName')
  mirror(path('body', 1, 2, 2, 1), 'name', 'profileName')
  bind((e) => e.tag === 'h1' && /webdesigner/i.test(e.text), 'headline')
  bind(/^Hi, ich bin/i, 'bio', 'intro')
  bind(/^Ausgewählte Projekte/i, 'section')
  bind((e) => e.tag === 'h3' && /^PATTI$/i.test(e.text), 'title1')
  bind((e) => e.tag === 'h3' && /^DEINBIR$/i.test(e.text), 'title2')
  bind((e) => e.tag === 'a' && /^01 PATTI/i.test(e.text), 'link1')
  bind((e) => e.tag === 'a' && /^DEINBIR 02/i.test(e.text), 'link2')
  edit(/^PT WEBS$/i, 'LAB NOTES')
  edit(/^Alle Projekte$/i, 'All projects')
  edit(/^Womit kann ich/i, 'How can I help?')
  bind(/^Webdesign$/i, 'role')
  bind(/^Individuelle Websites/i, 'experience')
  edit(/^Entwicklung$/i, 'Tools')
  bind(/^Vom Design zur/i, 'skills')
  edit(/^\.{3}und mehr/i, 'Education')
  bind(/^Animationen,/i, 'education')
  // Replace attributed testimonials with neutral project notes.
  edit(/^Das sagen meine/i, 'Behind the work')
  const rows = [
    [
      'A flexible grid gives long reads and quick updates room to coexist.',
      'Editorial design',
      'Layout study',
    ],
    ['I made the product filters easier to use on a small screen.', 'Storefront', 'Interaction study'],
    ['I tested the same transitions with a keyboard and reduced motion.', 'Motion', 'Accessibility study'],
  ]
  for (const [description, subject, topic] of rows) {
    const quote = edit(/^"/, description)
    const card = quote.split('>').slice(0, -2).join('>')
    extra(path(card, 2, 1), subject)
    extra(path(card, 2, 2), topic)
  }
  edit(/^LASS UNS/i, "LET'S TALK!")
  edit(/^Du hast/i, 'Have a project in mind? I would love to hear what you are working on.')
  edit(/^\+\d{2}/, 'Email me')
  bind((e) => e.tag === 'a' && e.text.includes('@'), 'email')
  bind(/^LinkedIn$/i, 'profile')
  bind(/^tischendorf/i, 'name', 'lastName')
  bind(/^©/, 'name', 'copyright')
  edit(/^Anfrage stellen$/i, 'Get in touch')
  edit(/^Anfrage stellen$/i, 'Get in touch')
  edit(/^Impressum$/i, 'Legal')
  edit(/^Datenschutzerkl/i, 'Privacy')
  edit(/^DesignRush/i, 'Design directory')
  extra(path('body', 2, 'header:1', 1, 2, 1, 1, 2, 2, 'a:5'), 'Contact')
  extra(path('body', 2, 'main:1', 'section:3', 1, 1, 3, 2, 1, 1, 1), 'View project')
  return result({
    name: 'Mira Ellis',
    headline: 'Designer & web developer',
    role: 'Website design',
    bio: 'I design and build websites for independent studios, galleries and shops.',
    section: 'Selected projects',
    title1: 'STILL',
    title2: 'LANTERN',
    experience: 'I take sites from the first sketch to accessible, responsive pages.',
    skills: 'Figma, Webflow, CSS, JavaScript and motion design.',
    education: 'Visual communication and interaction design.',
    email: 'mira@example.org',
    profile: 'https://example.org/mira',
    link1: 'https://example.org/still',
    link2: 'https://example.org/lantern',
  })
}

function vandana(source) {
  const { result, bind, edit, mirror, extra } = planner(source)
  bind((e) => e.tag === 'a' && /^VANDANA/i.test(e.text), 'name')
  mirror(path('body', 1, 1, 'a:1'), 'name')
  mirror(path('body', 'main:1', 'section:1', 'h1:1'), 'name')
  bind((e) => e.tag === 'p' && /productdesigner|designengineer/i.test(e.text.replace(/\s+/g, '')), 'headline')
  bind(/^PRODUCT DESIGNER AT/i, 'role')
  bind(/^I DESIGN PRODUCTS/i, 'bio')
  bind(/^SELECTED WORK$/i, 'section')
  bind((e) => e.tag === 'h3', 'title1')
  bind((e) => e.tag === 'p' && /^PRODUCT DESIGNER/i.test(e.text), 'role')
  bind((e) => e.tag === 'p' && /^A voice AI/i.test(e.text), 'body1')
  bind(/^VIEW CASE STUDY/i, 'link1')
  bind(/^Open the .* case study/i, 'link1')
  bind(/^SOFIYA$/i, 'title1')
  bind(/^POMU$/i, 'title2')
  bind(/^Product design ●/i, 'skills')
  bind(/^Product design ●/i, 'skills')
  bind(/^HI, I/i, 'name', 'greeting')
  bind(/^I did my undergrad/i, 'education')
  bind(/^When I/i, 'experience')
  bind(/^EMAIL ↗/i, 'email')
  bind(/^LINKEDIN ↗/i, 'profile')
  bind(/^VANDANA$/i, 'name', 'firstName')
  bind(/^RAJESH$/i, 'name', 'lastName')
  bind((e) => e.tag === 'a' && e.text.includes('@'), 'email')
  bind(/^linkedin\.com/i, 'profile', 'displayURL')
  bind(/^OPEN ↗/i, 'profile')
  edit(/^NEW YORK CITY$/i, 'DUBLIN')
  mirror(path('body', 1, 2, 2, 'a:1'), 'email')
  mirror(path('body', 1, 2, 2, 'a:2'), 'profile')
  const work = path('body', 'main:1', 'section:3')
  mirror(path(work, 1, 1, 'p:3'), 'title1')
  mirror(path(work, 2, 1, 'h2:1'), 'section')
  extra(path(work, 2, 1, 'p:1'), 'A few studies in product design, visual identity and code.')
  // The small-screen layout uses its own set of five cards.
  const studies = [
    [
      /^KNOWN SOURCE$/i,
      'Study 03',
      'Research',
      'How could a visitor find the right item with fewer filters?',
    ],
    [
      /^HACKNYU$/i,
      'Study 04',
      'Identity',
      'A flexible event identity across printed materials and digital displays.',
    ],
    [
      /^PLAYGROUND$/i,
      'Playground',
      'Experiments',
      'Small interactive sketches exploring texture, light and movement.',
    ],
  ]
  for (let i = 1; i <= 5; i++) {
    const card = path(work, 2, 'article:' + i)
    const name = path(card, 'a:1', 'span:1')
    const role = path(card, 'a:1', i === 1 ? 'span:3' : 'span:2')
    const body = path(card, 1, 'p:1')
    if (i <= 2) {
      mirror(name, 'title' + i)
      mirror(role, 'role')
      mirror(body, 'body' + i)
      mirror(path(card, 1, 'a:1'), 'link' + i)
    } else {
      const [match, title, label, summary] = studies[i - 3]
      edit(match, title)
      extra(name, title)
      extra(role, label)
      extra(body, summary)
    }
  }
  return result({
    name: 'Anika Rao',
    headline: 'Product designer',
    role: 'Interaction designer',
    bio: 'I turn product research into prototypes and build the details that make them feel natural to use.',
    section: 'Selected work',
    title1: 'Orbit',
    title2: 'Loom',
    body1: 'A calmer way for care teams to organize calls, spot gaps and plan their day.',
    body2: 'A visual sourcing tool that helps designers turn a rough sketch into a production brief.',
    link1: 'https://example.org/orbit',
    link2: 'https://example.org/loom',
    skills: 'Product design ● Interaction ● UX research ● Front-end ● Prototyping ●',
    education:
      'I studied visual communication before moving into interaction design. Studying how people read, navigate and learn still shapes the way I work.',
    experience: 'I work across product research, prototyping and front-end development.',
    email: 'anika@example.org',
    profile: 'https://example.org/anika',
  })
}

function animaticss(source) {
  const { result, bind, edit, mirror, extra } = planner(source)
  bind(/^<\/animaticss>/i, 'name', 'logo')
  edit(/^Escríbeme/i, 'Contact')
  bind(/^ANIMA$/, 'name', 'firstName')
  bind(/^TICSS$/, 'name', 'lastName')
  bind((e) => e.tag === 'h1', 'headline')
  bind(/^CALCO VUESTRO/i, 'bio')
  bind(/^Desarrollo web a medida$/i, 'role')
  edit(/^Servicios$/i, 'Projects')
  edit(/^Sobre mí$/i, 'About me')
  edit(/^Proceso$/i, 'Process')
  const labels = [
    'Precision',
    'Detail',
    'Interaction',
    'Motion',
    'Experience',
    'Rhythm',
    'Flow',
    'Elegance',
    'Impact',
    'Character',
    'Identity',
    'Quality',
    'Clarity',
    'Expression',
    'Depth',
    'Curiosity',
    'Intent',
  ]
  for (const word of labels)
    edit(
      (e) => e.tag === 'div' && e.section === 'about' && /^[A-ZÁÉÍÓÚ]{4,}$/.test(e.text),
      word.toUpperCase(),
    )
  bind(/^Servicios$/i, 'section')
  bind(/^1 .*Desarrollo/i, 'title1')
  bind(/^Desarrollos web/i, 'body1')
  bind(/^2 .*Mejora/i, 'title2')
  bind(/^Refactorizaci/i, 'body2')
  edit(/^3 .*Consultor/i, 'Tools')
  bind(/^Apoyo puntual/i, 'skills')
  edit(/^Sobre mí$/i, 'About me')
  bind(/^Trabajo con estudios/i, 'experience')
  bind(/^Mi papel/i, 'education')
  edit(/^Pongo especial/i, 'I pay attention to type, timing and how the work feels on a phone.')
  edit(/^Entiendo que/i, 'I like to work with the people who will look after a site once it ships.')
  const process = edit(/^1 .*Acompa/i, '01. Meet')
  edit(/^2 .*Revisi/i, '02. Plan')
  edit(/^3 .*Desarrollo/i, '03. Build')
  edit(/^4 .*Ajustes/i, '04. Review')
  const processRoot = process.split('>').slice(0, -3).join('>')
  extra(path(processRoot, 1, 1), 'Process')
  const descriptions = [
    'We talk through the audience, visual direction and scope.',
    'I review the designs and test tricky interactions early.',
    'I build the layout, type and motion across screen sizes.',
    'We review the finished pages and fine-tune the details together.',
  ]
  descriptions.forEach((text, i) => extra(path(processRoot, 2, 1, i + 1), text))
  const workButton = edit(/VER PROYECTO/i, '[ VIEW PROJECT ]')
  const section = workButton.split('>').slice(0, -3).join('>')
  const works = path(section, 4, 1, 3)
  mirror(path(works, 'a:1'), 'title1')
  mirror(path(works, 'a:2'), 'title2')
  for (let i = 3; i <= 12; i++) extra(path(works, 'a:' + i), 'study[' + String(i).padStart(2, '0') + ']')
  extra(path(section, 5, 1, 2, 'p:1'), 'Creative')
  extra(path(section, 5, 1, 2, 'p:2'), 'solutions')
  edit(/^¡HAGAMOS/i, "LET'S")
  edit(/^ALGO INCREÍBLE/i, 'MAKE SOMETHING')
  edit(/^JUNTOS!/i, 'TOGETHER')
  bind(/@ANIMATICSS/i, 'email')
  edit(/^Aviso legal$/i, 'Legal')
  edit(/^Privacidad$/i, 'Privacy')
  edit(/^Dispositivo$/i, 'Device')
  const menu = path('body', 'header:1', 1, 1, 1, 1, 1)
  for (const [i, name] of ['Home', 'About', 'Projects', 'Process', 'Contact'].entries()) {
    extra(path(menu, 2, 1, 1, i + 1), name)
    extra(path(menu, 3, 2, 2, i + 1), name)
  }
  return result({
    name: 'Theo Voss',
    headline: 'Interactive websites for independent studios.',
    bio: 'I turn design files into fast, expressive sites with motion and code.',
    role: 'Creative web developer',
    section: 'Selected projects',
    title1: 'Signal',
    body1: 'An interactive identity for a music festival, built around a changing grid of lights.',
    title2: 'Slipstream',
    body2: 'A launch site for a cycling collective, with a gallery that moves with the scroll.',
    skills: 'JavaScript, WebGL, CSS and creative development.',
    experience: 'I build websites with design studios, artists and creative teams.',
    education: 'My background in visual communication shapes how I approach development.',
    email: 'theo@example.org',
  })
}

export function capturedFields(key, elements) {
  if (key === 'animaticss') return animaticss(elements)
  if (key === 'patrick') return patrick(elements)
  if (key === 'vandana') return vandana(elements)
  throw Error('Unknown captured template.')
}
