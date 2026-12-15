// Template copy is for previews and manual starts only. It never enters a résumé match.
const profiles = {
  motion: {
    name: 'Theo Voss',
    role: 'Motion designer',
    headline: 'I build worlds in motion.',
    bio: 'I turn type, light and sound into title sequences and visual identities for music and film.',
    title1: 'Signal bloom',
    body1: 'A looping study in translucent glass for the release of a debut electronic record.',
    title2: 'Slipstream',
    body2: 'A launch film built from close passes, long exposures and the rhythm of a bicycle chain.',
    skills: 'Cinema 4D, Houdini, After Effects, creative coding',
    experience: 'Independent motion designer working with directors and sound artists.',
    alt1: 'A glowing folded glass sculpture',
    alt2: 'A bicycle in motion',
  },
  portrait: {
    name: 'Mira Ellis',
    role: 'Independent designer',
    headline: 'Web designer & developer',
    bio: 'I design and build editorial websites for the people behind objects, spaces and small studios.',
    title1: 'Arc Studio',
    body1: 'I paired a modular type system with a tactile product gallery for a furniture collection.',
    title2: 'Field House',
    body2: 'A new home for an architecture practice, with project journals and a quiet photographic index.',
    skills: 'Art direction, typography, Webflow, JavaScript',
    experience: 'Designer and front-end developer based in Bristol.',
    alt1: 'A polished metal chair in natural light',
    alt2: 'A concrete home among trees',
  },
  product: {
    name: 'Anika Rao',
    role: 'Interaction & UX',
    headline: 'Product designer',
    bio: 'I watch how people use everyday tools, then turn the moments where they hesitate into simpler interactions.',
    title1: 'Frequency',
    body1: 'I redesigned headphone pairing and tested a new listening mode switch with first-time users.',
    title2: 'Lens kit',
    body2: 'I built a reusable component library that lets a small team prototype with colour and light.',
    skills: 'User research, prototyping, accessibility, design systems',
    experience: 'Product designer working with hardware and software teams in Dublin.',
    alt1: 'Over-ear headphones against a blue background',
    alt2: 'Stacked acrylic blocks in warm light',
  },
}
export function sampleText(edition) {
  const profile = profiles[edition]
  return {
    ...profile,
    section: 'Selected work',
    email: profile.name.split(' ')[0].toLowerCase() + '@example.org',
    profile: 'https://example.org/',
    link1: 'https://example.org/work/1',
    link2: 'https://example.org/work/2',
  }
}
export function samplePhotos(edition) {
  const offset = Object.keys(profiles).indexOf(edition)
  return Object.fromEntries(
    ['portrait', 'photo1', 'photo2'].map((field, index) => [
      field,
      '/studio/sample-' + (offset + index * 3) + '.jpg',
    ]),
  )
}
