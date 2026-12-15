import { preset, templates } from './model.mjs'
import { sampleText, samplePhotos } from './samples.mjs'
import { markup, stylesheet } from './render.mjs'

// Fictional examples for the gallery and full-size previews only.
const examples = {
  Folio: {
    name: 'Mila Chen',
    role: 'Product designer',
    headline: 'Design for everyday life.',
    bio: 'I design tools for people planning a trip, finding a home or getting around a new city.',
    skills: 'Interaction design, prototyping, user research',
    title1: 'The next train',
    body1: 'A trip planner that keeps platform changes and delays in view.',
    title2: 'Open House',
    body2: 'A shared shortlist for people looking for a place to live.',
  },
  Source: {
    name: 'Theo Park',
    role: 'Frontend engineer',
    headline: 'I build tools for the web.',
    bio: 'I work on browser tools, accessible components and fast interfaces for developers.',
    skills: 'TypeScript, React, Node.js, accessibility',
    title1: 'Branch explorer',
    body1: 'A visual history of commits for teams reviewing large changes.',
    title2: 'Keymap',
    body2: 'A keyboard navigation tester for design systems.',
  },
  Evidence: {
    name: 'Nina Adey',
    role: 'Data analyst',
    headline: 'Cities, seen through data.',
    bio: 'I map the way people travel and use public space, from rush hour to the last bus home.',
    skills: 'SQL, Python, geospatial analysis',
    title1: 'After hours',
    body1: 'An atlas of night bus access across the city.',
    title2: 'Side streets',
    body2: 'A comparison of walking routes around busy junctions.',
  },
  Byline: {
    name: 'Ada Reyes',
    role: 'Writer and editor',
    headline: 'Stories from the margins.',
    bio: 'I write essays and reported features about migration, memory and the places we call home.',
    skills: 'Reporting, interviews, copy editing',
    title1: 'Letters from the coast',
    body1: 'An oral history of a fishing village in winter.',
    title2: 'A borrowed kitchen',
    body2: 'A personal essay on recipes carried between countries.',
  },
  Cut: {
    name: 'Luca Noor',
    role: 'Film editor',
    headline: 'A feel for rhythm.',
    bio: 'I cut short films and music videos, following the small details that make a scene feel alive.',
    skills: 'Editing, sound design, colour grading',
    title1: 'Night shift',
    body1: 'A short documentary about the people who keep the city moving.',
    title2: 'Afterimage',
    body2: 'A music video assembled from one continuous take.',
  },
  Signal: {
    name: 'Rae Patel',
    role: 'Creative strategist',
    headline: 'Voices that travel.',
    bio: 'I help independent brands find their voice, from launch films to the first email in your inbox.',
    skills: 'Brand strategy, copywriting, campaigns',
    title1: 'Morning club',
    body1: 'A launch campaign for a neighbourhood coffee roaster.',
    title2: 'Walk this way',
    body2: 'A series of guides to independent shops.',
  },
  Fieldnotes: {
    name: 'Noa Fields',
    role: 'Design researcher',
    headline: 'How people make things work.',
    bio: 'I spend time with people at work to understand the habits behind their everyday decisions.',
    skills: 'Field studies, interviews, synthesis',
    title1: 'Life at the counter',
    body1: 'Field observations from independent retailers.',
    title2: 'Shared tools',
    body2: 'Interviews with makers who work in community studios.',
  },
  Studio: {
    name: 'Iris Okafor',
    role: 'Brand designer',
    headline: 'Identity in motion.',
    bio: 'I build visual identities for galleries, musicians and festivals across print and screen.',
    skills: 'Art direction, typography, motion design',
    title1: 'Duet',
    body1: 'A modular poster series for a chamber music festival.',
    title2: 'Paper room',
    body2: 'A new identity for a small independent gallery.',
  },
  Bridge: {
    name: 'Alex Silva',
    role: 'Teacher turned UX designer',
    headline: 'From classrooms to interfaces.',
    bio: 'I use what I learned teaching adults to design software that makes the first step easier.',
    skills: 'Workshop facilitation, prototyping, usability testing',
    title1: 'First steps',
    body1: 'A guided introduction to online learning for adult students.',
    title2: 'Lesson kit',
    body2: 'A toolkit for teachers preparing small group sessions.',
  },
  Debut: {
    name: 'Eli Brooks',
    role: 'Junior developer',
    headline: 'Learning by building.',
    bio: 'I make small web apps for student clubs and community groups. I’m looking for my first role.',
    skills: 'HTML, CSS, JavaScript, Git',
    title1: 'Study hall',
    body1: 'A timetable that helps classmates find a free room.',
    title2: 'Club calendar',
    body2: 'A shared schedule of events for campus societies.',
  },
}

export function sampleFields(index) {
  const { edition } = preset(index)
  if (edition) return { ...sampleText(edition), ...samplePhotos(edition) }
  const example = examples[templates[index][0]]
  return {
    ...example,
    section: 'Selected work',
    experience: example.role + ' · Independent projects',
    education: 'School of Arts and Technology',
    email: example.name.split(' ')[0].toLowerCase() + '@example.org',
    profile: 'https://example.org/',
    link1: 'https://example.org/work/1',
    link2: 'https://example.org/work/2',
  }
}

// A single still of the line artwork from motion.mjs. Gallery tiles never
// allocate a WebGL context, subscribe to pointer events or run a frame loop.
function drawStill(canvas) {
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.translate(128, 128)
  ctx.strokeStyle = canvas.dataset.color
  ctx.lineWidth = 0.9
  const ring = canvas.dataset.mode === 'webgl'
  if (ring) {
    ctx.scale(1, -1)
    ctx.rotate(0.56)
  }
  for (let i = 0; i < 40; i++) {
    ctx.beginPath()
    if (ring) {
      // Project a lower-resolution version of the fluted ring at t = 0.
      for (let step = 0; step <= 96; step++) {
        const a = (step * Math.PI) / 48
        const phase = (i * Math.PI) / 20 + 2 * a
        const radius = 0.6 + 0.16 * Math.cos(phase) + 0.1 * Math.sin(3 * a)
        const y = radius * Math.sin(a)
        const z = 0.22 * Math.sin(phase) + 0.24 * Math.cos(3 * a)
        const scale = 128 / (1 - 0.19 * (y * Math.sin(0.99) + z * Math.cos(0.99)))
        ctx.lineTo(scale * radius * Math.cos(a), scale * (y * Math.cos(0.99) - z * Math.sin(0.99)))
      }
    } else {
      ctx.rotate(Math.PI / 40)
      ctx.ellipse(13 * Math.sin(i * 0.12), 0, 104, 48 + 18 * Math.cos(i * 0.23), 0, 0, Math.PI * 2)
    }
    ctx.stroke()
  }
}

export function templateCover(index) {
  if (preset(index).edition) {
    const cover = document.createElement('img')
    cover.alt = ''
    cover.src = '/studio/cover-' + index + '.jpg'
    return cover
  }
  const cover = document.createElement('span')
  cover.inert = true
  cover.setAttribute('aria-hidden', 'true')
  const root = cover.attachShadow({ mode: 'open' })
  const theme = preset(index)
  // Fit the desktop stylesheet to a 1,000px-wide virtual page. Container
  // units keep the thumbnail proportional even inside a narrow phone grid.
  const css = stylesheet(theme)
    .split('@media')[0]
    .replace(':root', ':host')
    .replace('body{', 'main{')
    .replace(/(\d+(?:\.\d+)?)(vw|px)\b/g, (_, n, unit) => (unit === 'px' ? n / 10 : n) + 'cqw')
  root.innerHTML = `<style>
    :host {display:block; width:100%; aspect-ratio:16/10; container-type:inline-size;
      overflow:hidden; pointer-events:none; text-align:left; background:${theme.background}}
    ${css}
  </style>${markup({ theme, fields: sampleFields(index) })}`
  const canvas = root.querySelector('canvas')
  if (canvas) drawStill(canvas)
  return cover
}
