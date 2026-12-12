import { readFileSync } from 'node:fs'

const siteTitle = 'Normie – Turn Websites into Editable Code'
const description =
  'Turn a public website URL into an editable project. Preview pages on desktop and mobile, compare the results, and download the code and assets in a ZIP.'
const imageAlt = 'Normie logo and the words “Turn websites into editable code”'
const privatePages = {
  '/dashboard': ['Downloads', 'Browse and search projects saved on this device.'],
  '/result': ['Project preview', 'Preview a saved project, inspect its code and review the quality report.'],
  '/start': ['Building your project', 'View the progress of your current project.'],
}

export function siteOrigin(local) {
  if (!process.env.NORMIE_PUBLIC_URL) return local
  const url = new URL(process.env.NORMIE_PUBLIC_URL)
  if (url.protocol !== 'https:' || url.href !== url.origin + '/') {
    throw Error('NORMIE_PUBLIC_URL must be an HTTPS origin without a path, credentials or query.')
  }
  return url.origin
}

export function homePage(url) {
  return ['/', '/start', '/livery-build/start'].includes(url.pathname) && !url.search
}

export function renderShell(url, site) {
  const home = homePage(url)
  const [label, summary] = privatePages[url.pathname] || [
    'Workspace',
    'Work on your saved projects in Normie.',
  ]
  const title = home ? siteTitle : label + ' · Normie'
  const metadata = [
    '<title>' + title + '</title>',
    '<meta name="description" content="' + (home ? description : summary) + '">',
    '<meta name="robots" content="' +
      (home ? 'index, follow, max-image-preview:large' : 'noindex, nofollow, noarchive') +
      '">',
  ]
  if (home) {
    const root = site + '/'
    const image = root + 'normie-card.png'
    const graph = {
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebSite', '@id': root + '#website', name: 'Normie', url: root, inLanguage: 'en' },
        {
          '@type': 'SoftwareApplication',
          name: 'Normie',
          url: root,
          description,
          applicationCategory: 'DeveloperApplication',
          operatingSystem: 'Windows',
          image,
          logo: root + 'icon-512.png',
          featureList: [
            'Website capture',
            'Responsive preview',
            'Source code browser',
            'Screenshot comparison',
            'ZIP export',
          ],
        },
      ],
    }
    metadata.push('<link rel="canonical" href="' + root + '">')
    for (const [key, value] of Object.entries({
      'og:type': 'website',
      'og:site_name': 'Normie',
      'og:title': siteTitle,
      'og:description': description,
      'og:url': root,
      'og:image': image,
      'og:image:width': 1200,
      'og:image:height': 630,
      'og:image:type': 'image/png',
      'og:image:alt': imageAlt,
      'twitter:card': 'summary_large_image',
      'twitter:title': siteTitle,
      'twitter:description': description,
      'twitter:image': image,
      'twitter:image:alt': imageAlt,
    })) {
      metadata.push(
        '<meta ' + (key.startsWith('og:') ? 'property' : 'name') + '="' + key + '" content="' + value + '">',
      )
    }
    metadata.push('<script type="application/ld+json">' + JSON.stringify(graph) + '</script>')
  }
  const template = readFileSync('builder.html', 'utf8')
  const html = template.replace('<!-- metadata -->', () => metadata.join('\n'))
  return home ? html.replace('<section id="create" hidden>', '<section id="create">') : html
}

const brandAssets = new Map([
  ['/favicon.ico', 'image/x-icon'],
  ['/normie.svg', 'image/svg+xml'],
  ['/apple-touch-icon.png', 'image/png'],
  ['/icon-192.png', 'image/png'],
  ['/icon-512.png', 'image/png'],
  ['/normie-card.png', 'image/png'],
  ['/site.webmanifest', 'application/manifest+json'],
])
export function publicAsset(path, site, send) {
  if (brandAssets.has(path)) {
    send(readFileSync('.' + path), brandAssets.get(path))
  } else if (path === '/robots.txt') {
    send(
      'User-agent: *\nAllow: /\nDisallow: /local/\nDisallow: /downloads/\nSitemap: ' +
        site +
        '/sitemap.xml\n',
      'text/plain; charset=utf-8',
    )
  } else if (path === '/sitemap.xml') {
    send(
      '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>' +
        site +
        '/</loc></url></urlset>',
      'application/xml; charset=utf-8',
    )
  } else return false
  return true
}
