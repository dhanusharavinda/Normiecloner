import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { launchBrowser } from './browser.mjs'
import { createStudio } from './studio.mjs'

// Two different captures of one host must keep separate design and portfolio drafts.
function fixture(title) {
  return zipSync({
    'public/__capture/page-1.html': strToU8(
      '<!doctype html><html><body><header><strong>Original author</strong></header>' +
        '<main><h1>' +
        title +
        '</h1><h2>Selected projects</h2>' +
        '<p>Stories from the studio</p></main></body></html>',
    ),
    'TOUR.md': strToU8('- https://studio.example/ → / · Interactive capture'),
    'quality.json': strToU8(JSON.stringify({ summary: { build: 'passed' } })),
  })
}

test(
  'local design drafts survive reload, merge with matching, and reopen without a second credit',
  { timeout: 90000 },
  async (t) => {
    const work = join(import.meta.dirname, 'work')
    await mkdir(work, { recursive: true })
    const directory = await mkdtemp(join(work, 'studio-saved-'))
    const files = ['first.zip', 'second.zip']
    let studio,
      browser,
      matches = 0
    const server = createServer((req, res) => {
      if (req.url === '/local/history') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        return res.end(
          JSON.stringify(
            files.map((file) => ({ file, mode: 'interactive', host: 'studio.example', created: Date.now() })),
          ),
        )
      }
      return studio(req, res)
    })
    t.after(async () => {
      await browser?.close()
      studio?.close()
      if (server.listening) await new Promise((resolve) => server.close(resolve))
      assert.equal(dirname(directory), work)
      await rm(directory, { recursive: true, force: true, maxRetries: 5 })
    })
    await writeFile(join(directory, files[0]), fixture('First design'))
    await writeFile(join(directory, files[1]), fixture('Second design'))
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port
    const headers = { origin, 'x-studio': '1' }
    const api = origin + '/studio/api/'
    const custom = 'Work I want to show'
    const creative = 'A collection of accessible interfaces'
    studio = createStudio({
      origin,
      directory,
      resolveArchive(file) {
        assert.ok(files.includes(file))
        return join(directory, file)
      },
      async mapper({ text, elements }) {
        matches++
        const [name, headline] = text.split('\n')
        const id = (tag) => elements.find((el) => el.tag === tag).id
        return {
          fields: { name, headline },
          bindings: { [id('strong')]: 'name', [id('h1')]: 'headline' },
          edits: { [id('h2')]: 'Suggested section title', [id('p')]: creative },
        }
      },
    })
    browser = await launchBrowser()
    const page = await browser.newPage()
    page.setDefaultTimeout(15000)
    const errors = []
    const plays = []
    page.on('pageerror', (err) => errors.push(err.name))
    page.on('request', (req) => {
      if (req.url() === api + 'play') plays.push(req.postDataJSON().id)
    })
    const edit = (file) => origin + '/studio?clone=' + file + '&edit=1'
    const me = async () => (await page.request.get(api + 'me', { headers })).json()
    const scene = page.frameLocator('iframe[title="Personalized website"]')
    const text = async (tag, value) => {
      const target = scene.locator(tag)
      await target.filter({ hasText: value }).waitFor({ timeout: 30000 })
      assert.equal(await target.textContent(), value)
    }
    const staged = async (title, remaining) => {
      await text('h1', title)
      await page.locator('#content').waitFor()
      assert.equal(await page.innerText('#publish'), 'Add résumé')
      const current = await me()
      assert.equal(current.remaining, remaining)
      const generation = plays.at(-1)
      assert.ok(generation)
      const blocked = await page.request.post(api + 'publish', {
        headers,
        data: {
          slug: 'saved-design',
          version: current.site?.version ?? null,
          project: { generation, clone: true, fields: { name: 'Riley Hart', headline: 'Designer' } },
        },
      })
      assert.equal(blocked.status(), 409)
      assert.match((await blocked.json()).error, /résumé/)
      assert.equal((await me()).site?.version, current.site?.version)
      return generation
    }
    await page.goto(edit(files[0]))
    const initial = await staged('First design', 10)
    await scene.locator('h2').click()
    await page.locator('#replacement').fill(custom)
    await text('h2', custom)
    await page.locator('#saved').filter({ hasText: 'Saved on this device' }).waitFor()
    // Restoring an expired player returns the descriptor needed to remount
    // it. Rapid focus changes must not fetch the same descriptor again.
    const beforeRefresh = plays.length
    await page.route('**/studio/api/play', async (route) => {
      const response = await route.fetch()
      const descriptor = await response.json()
      descriptor.url += '&renewed=1'
      await route.fulfill({ response, json: descriptor })
    })
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
    await page.locator('iframe[title="Personalized website"][src*="renewed=1"]').waitFor()
    await text('h2', custom)
    await page.evaluate(() => {
      for (let i = 0; i < 5; i++) document.dispatchEvent(new Event('visibilitychange'))
    })
    await me()
    assert.equal(plays.length, beforeRefresh + 1)
    await page.unroute('**/studio/api/play')
    await page.reload()
    assert.equal(await staged('First design', 10), initial)
    await text('h2', custom)
    assert.equal(matches, 0)
    await page.click('#publish')
    await page.locator('#upload').waitFor()
    await page.setInputFiles('#file', {
      name: 'resume.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Riley Hart\nProduct designer\nI design accessible interfaces.'),
    })
    // Reload between the server committing the credit and the browser
    // receiving the result. The saved design and the match must both survive.
    let finished
    const committed = new Promise((resolve) => {
      finished = resolve
    })
    await page.route('**/studio/api/job?*', async (route) => {
      const response = await route.fetch()
      if ((await response.json()).state === 'done') {
        finished()
        return route.abort()
      }
      await route.fulfill({ response })
    })
    await page.click('#create')
    await committed
    const pending = await page.evaluate(() => JSON.stringify(sessionStorage))
    assert.doesNotMatch(pending, /Riley Hart|Product designer|accessible interfaces/)
    await page.unroute('**/studio/api/job?*')
    await page.reload()
    await page.locator('#complete').waitFor()
    await text('h1', 'Product designer')
    await text('strong', 'Riley Hart')
    await text('h2', custom)
    await text('p', creative)
    await page.click('#publish')
    await page.click('#confirm')
    await page.locator('#published').waitFor()
    const published = await me()
    assert.equal(published.site.project.generation, initial)
    assert.equal(published.remaining, 9)
    assert.equal(matches, 1)
    await page.goto(edit(files[1]))
    assert.notEqual(await staged('Second design', 9), initial)
    await text('h2', 'Selected projects')
    await text('p', 'Stories from the studio')
    await page.goto(edit(files[0]))
    await page.locator('#content').waitFor()
    await text('h1', 'Product designer')
    await text('h2', custom)
    await text('p', creative)
    assert.equal(await page.innerText('#publish'), 'Publish')
    assert.equal((await me()).remaining, 9)
    assert.equal(matches, 1)
    await page.click('#rematch')
    await page.locator('#upload').waitFor()
    await text('h1', 'First design')
    await page.click('#reset')
    await page.click('[data-tab=content]')
    await text('h1', 'Product designer')
    await text('h2', custom)
    assert.equal((await me()).remaining, 9)
    assert.equal(matches, 1)
    assert.deepEqual(errors, [])
  },
)
