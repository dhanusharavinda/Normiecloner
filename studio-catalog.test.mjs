import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { strToU8, zipSync } from 'fflate'
import { launchBrowser } from './browser.mjs'
import { createStudio } from './studio.mjs'
import { preset } from './portfolio/model.mjs'

const source = 'https://folio.example/'
const title = 'Moving type'
const plan = { bindings: { e1: 'name', e2: 'headline', e5: 'section' }, omit: ['e4'] }

async function setup(t, hosted = false, overrides = {}) {
  const work = join(import.meta.dirname, 'work')
  await mkdir(work, { recursive: true })
  const directory = await mkdtemp(join(work, 'catalog-'))
  const zip = zipSync({
    'public/__capture/page-1.html': strToU8(
      '<!doctype html><head><style>body{background:rgb(42, 22, 38);color:white}h1{font-size:62px}</style></head>' +
        '<body><strong>Original studio</strong><h1>Original work</h1><p>Old biography</p><span>Former employer</span>' +
        '<h2>Our work</h2><script>document.body.dataset.motion="loaded"</script></body>',
    ),
  })
  const archive = createHash('sha256').update(zip).digest('hex')
  await mkdir(join(directory, 'playback'))
  await writeFile(join(directory, 'playback', archive + '.zip'), zip)
  const elements = ['strong', 'h1', 'p', 'span', 'h2'].map((tag, i) => ({
    id: 'e' + (i + 1),
    section: i ? 'intro' : 'header',
    tag,
    kind: 'text',
    text: ['Original studio', 'Original work', 'Old biography', 'Former employer', 'Our work'][i],
    selector: 'body>' + tag + ':nth-of-type(1)',
  }))
  const count = { captures: 0, normalizations: 0, matches: 0 }
  let studio
  const server = createServer((req, res) => {
    if (req.url === '/local/history') return res.end('[]')
    if (hosted && req.headers.origin === local) req.headers.origin = origin
    return studio(req, res)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const local = 'http://127.0.0.1:' + server.address().port
  const origin = hosted ? local.replace('http:', 'https:') : local
  function restart(curator = '', domain = hosted ? 'sites.example.org' : '') {
    studio?.close()
    studio = createStudio({
      origin,
      directory,
      curator,
      domain,
      async read(url) {
        count.captures++
        assert.equal(url, source)
        return {
          archive,
          host: 'folio.example',
          preview: Buffer.from([255, 216, 255, 217]),
          theme: preset(1),
          elements,
        }
      },
      async normalizer(input) {
        count.normalizations++
        assert.deepEqual(Object.keys(input), ['elements'])
        return plan
      },
      async mapper({ text, elements }) {
        count.matches++
        assert.equal(elements[0].templateField, 'name')
        const [name, headline, bio] = text.split('\n')
        // Neither conflicting assignments nor arbitrary edits can change the curated positions.
        return {
          fields: { name, headline, bio },
          bindings: { e1: 'headline', e2: 'name' },
          edits: { e1: 'Wrong name', e4: 'Wrong employer' },
        }
      },
      ...overrides,
    })
  }
  restart()
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve))
    studio.close()
    assert.equal(dirname(directory), work)
    await rm(directory, { force: true, recursive: true, maxRetries: 5 })
  })
  function client() {
    const headers = { 'x-studio': '1', origin: local, 'content-type': 'application/json' }
    return async (action, body, status = 200) => {
      const response = await fetch(
        local + '/studio/' + (action.startsWith('template-cover/') ? '' : 'api/') + action,
        {
          headers,
          method: body ? 'POST' : 'GET',
          body: body ? JSON.stringify(body) : undefined,
        },
      )
      if (response.headers.get('set-cookie'))
        headers.cookie = response.headers.get('set-cookie').split(';')[0]
      assert.equal(response.status, status, action)
      if (action.startsWith('template-cover/')) return response.arrayBuffer()
      return response.json()
    }
  }
  return { local, restart, client, count }
}

async function finish(api, action, body, state) {
  let job = await api(action, { requestId: randomUUID(), ...body })
  for (let n = 0; job.state === 'working' && n < 50; n++) {
    await delay(10)
    job = await api('job?id=' + job.id)
  }
  assert.equal(job.state, state, job.message)
  return job
}

test('captured templates keep the original runtime and remain editable when optional extraction fails', async (t) => {
  const requests = []
  const { client, count, local } = await setup(t, false, {
    curatedOnly: true,
    capturedOnly: true,
    async extractor(text) {
      requests.push(text)
      if (requests.length === 1) throw Object.assign(Error('Extraction unavailable'), { status: 503 })
      return { name: 'Kai Moss', headline: 'Designer' }
    },
  })
  const api = client()
  await api('me')
  await api('prepare', { requestId: randomUUID(), template: 10 }, 400)
  await finish(api, 'prepare', { url: source, libraryName: title }, 'template')
  const [draft] = (await api('templates')).items
  await api('template-edit', { ...draft, plan, published: true })
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.goto(local + '/studio?templates=1')
  await page.getByRole('button', { name: 'Preview ' + title }).click()
  assert.equal(await page.locator('#galleryList button').count(), 1)
  await page.click('#useDesign')
  const name = page.locator('#textFields [name=name]')
  await name.fill('Mika West')
  const frame = page.frameLocator('#cloneView iframe')
  await frame.getByText('Mika West', { exact: true }).waitFor()
  assert.equal(await frame.locator('body').getAttribute('data-motion'), 'loaded')
  assert.equal(await frame.locator('p').textContent(), 'Old biography')
  assert.match(await page.locator('#cost').textContent(), /9 of 10/)
  assert.deepEqual(requests, [])
  await page.click('#extractPanel summary')
  const resume = 'Kai Moss\nDesigner'
  await page.fill('#resumeText', resume)
  await page.click('#extractText')
  await page.locator('#extractNote').filter({ hasText: 'Extraction unavailable' }).waitFor()
  await name.fill('Remy West')
  await frame.getByText('Remy West', { exact: true }).waitFor()
  await page.click('#extractText')
  await page.waitForSelector('#applyText')
  assert.equal(await name.inputValue(), 'Remy West')
  await page.click('#applyText')
  await frame.getByText('Kai Moss', { exact: true }).waitFor()
  await page.click('#undo')
  await frame.getByText('Remy West', { exact: true }).waitFor()
  assert.deepEqual(requests, [resume, resume])
  assert.match(await page.locator('#cost').textContent(), /9 of 10/)
  assert.deepEqual(count, { captures: 1, normalizations: 0, matches: 0 })
  assert.deepEqual(errors, [])
})

test('curation is account restricted, survives restart and never shares an applicant or spends a curator credit', async (t) => {
  const { client, restart, count } = await setup(t, true)
  const admin = client(),
    visitor = client()
  for (const [api, username] of [
    [admin, 'curator'],
    [visitor, 'reader'],
  ])
    await api('signup', { username, password: randomUUID() })
  const me = await admin('me')
  assert.equal(me.canManageTemplates, false)
  restart(me.owner)
  assert.equal((await admin('me')).canManageTemplates, true)
  const input = { requestId: randomUUID(), url: source, libraryName: title, provider: 'openai' }
  await visitor('prepare', input, 403)
  const job = await finish(admin, 'prepare', input, 'template')
  assert.equal((await admin('prepare', input)).catalogId, job.catalogId)
  assert.equal((await admin('me')).remaining, 10)
  const [draft] = (await admin('templates')).items
  assert.equal(draft.published, false)
  assert.deepEqual((await visitor('templates')).items, [])
  await visitor('template-cover/' + draft.id, null, 404)
  await visitor('template-preview', draft, 404)
  await visitor('prepare', { requestId: randomUUID(), catalogId: draft.id, version: draft.version }, 404)
  await visitor('template-edit', { ...draft, plan, published: true }, 403)
  await admin('template-edit', { ...draft, plan: { bindings: { e2: 'portrait' } }, published: true }, 400)
  await admin('template-edit', { ...draft, plan, published: true })
  await admin('template-edit', { ...draft, remove: true }, 409)
  restart(me.owner, '')
  assert.equal((await admin('me')).canManageTemplates, false)
  assert.deepEqual((await visitor('templates')).items, [])
  await visitor('template-cover/' + draft.id, null, 404)
  restart(me.owner)
  const [listed] = (await visitor('templates')).items
  assert.equal(listed.name, title)
  assert.equal(listed.published, true)
  assert.equal((await visitor('template-cover/' + listed.id)).byteLength, 4)
  assert.equal((await visitor('template-preview', listed)).options, undefined)
  await visitor('prepare', { requestId: randomUUID(), catalogId: draft.id, version: draft.version }, 409)
  const selected = { catalogId: listed.id, version: listed.version }
  const generated = []
  for (const [api, name] of [
    [visitor, 'Jules'],
    [admin, 'Kai'],
  ]) {
    const ready = await finish(api, 'prepare', selected, 'ready')
    const done = await finish(
      api,
      'import',
      { sourceId: ready.id, text: name + '\nType designer\nMy story' },
      'done',
    )
    assert.equal(done.project.fields.name, name)
    assert.equal(done.remaining, 9)
    const view = await api('play', { id: done.project.generation })
    assert.equal(view.slots[0].field, 'name')
    assert.equal(view.slots[3].omit, true)
    assert.equal(done.project.edits.e1, undefined)
    generated.push(done.project)
  }
  assert.notEqual(generated[0].generation, generated[1].generation)
  await visitor('play', { id: generated[1].generation }, 404)
  const site = await visitor('publish', { slug: 'jules', version: null, project: generated[0] })
  await admin('template-edit', { ...listed, plan, published: false })
  assert.deepEqual((await visitor('templates')).items, [])
  const [hidden] = (await admin('templates')).items
  await admin('template-edit', { ...hidden, remove: true })
  assert.deepEqual((await admin('templates')).items, [])
  assert.equal((await visitor('me')).site.version, site.version)
  await visitor('play', { id: generated[0].generation })
  assert.deepEqual(count, { captures: 1, normalizations: 1, matches: 2 })
})

test(
  'gallery imports, previews and applies a developer correction on the animated capture',
  { timeout: 90000 },
  async (t) => {
    const { local, count } = await setup(t)
    const browser = await launchBrowser()
    t.after(() => browser.close())
    const page = await browser.newPage({ viewport: { width: 1366, height: 850 } })
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    await page.goto(local + '/studio')
    await page.locator('#galleryAdd').waitFor()
    assert.equal(await page.locator('#galleryList button').count(), 10)
    await page.locator('#galleryTabs [data-filter=saved]').click()
    await page.getByText('No interactive builds saved on this computer.').waitFor()
    await page.click('#browseTemplates')
    assert.equal(await page.locator('#galleryList button').count(), 10)
    await page.click('#closeGallery')
    await page.fill('#gallerySearch', 'writing')
    assert.equal(await page.locator('#galleryList button').count(), 1)
    await page.getByRole('button', { name: 'Preview Byline' }).click()
    await page.frameLocator('#detailFrame iframe').getByText('Ada Reyes').first().waitFor()
    await page.click('#closeGallery')
    await page.click('#galleryAdd')
    await page.fill('#galleryURL', source)
    await page.fill('#galleryName', title)
    await page.click('#buildTemplate')
    await page.locator('#listTemplate').waitFor()
    const sample = page.frameLocator('#detailFrame iframe')
    await sample.getByText('Mila Chen', { exact: true }).waitFor()
    const bio = page.locator('#mappingList label').filter({ hasText: 'Old biography' })
    const linked = page.locator('#mappingStatus [data-status=linked]')
    await linked.click()
    assert.equal(await linked.locator('span').textContent(), '3')
    assert.equal(await bio.isVisible(), false)
    await page.fill('#mappingSearch', 'former employer')
    assert.equal(await page.locator('#mappingList label:visible').count(), 1)
    assert.equal(await bio.isVisible(), false)
    await sample.locator('p').click()
    assert.equal(await bio.isVisible(), true)
    assert.equal(await bio.locator('select').evaluate((select) => document.activeElement === select), true)
    await sample.locator('body').evaluate((body) => (body.dataset.check = 'preserved'))
    await bio.locator('select').selectOption('bio')
    assert.equal(await linked.locator('span').textContent(), '4')
    await sample.locator('p').filter({ hasText: 'I design tools' }).waitFor()
    await bio.locator('select').selectOption('')
    await sample.getByText('Old biography').waitFor()
    await bio.locator('select').selectOption('bio')
    assert.equal(await sample.locator('body').getAttribute('data-check'), 'preserved')
    await page.click('#listTemplate')
    const card = page.getByRole('button', { name: 'Preview ' + title })
    await card.click()
    await page.click('#useDesign')
    await page.locator('#upload').waitFor()
    await page.setInputFiles('#file', {
      name: 'cv.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Jules Chen\nType designer\nMy story'),
    })
    await page.click('#create')
    await page.locator('#editPortfolio').waitFor()
    await page.click('#editPortfolio')
    const result = page.frameLocator('#cloneView iframe')
    await result.getByText('Jules Chen', { exact: true }).waitFor()
    await result.getByText('My story', { exact: true }).waitFor()
    assert.equal(await result.locator('h1').innerText(), 'Type designer')
    assert.equal(await result.locator('h2').innerText(), 'Selected work')
    assert.equal(await result.locator('body').getAttribute('data-motion'), 'loaded')
    assert.equal(await result.locator('h1').evaluate((el) => getComputedStyle(el).fontSize), '62px')
    assert.doesNotMatch(
      await result.locator('body').innerText(),
      /Former employer|Original studio|Mila Chen|Wrong/,
    )
    assert.match(await page.innerText('#cost'), /9 of 10/)
    assert.deepEqual(count, { captures: 1, normalizations: 1, matches: 1 })
    assert.deepEqual(errors, [])
  },
)
