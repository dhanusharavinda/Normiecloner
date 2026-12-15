import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { launchBrowser } from './browser.mjs'
import { createStudio } from './studio.mjs'

// A real saved capture. Its markup, external CSS and external script must all
// survive the transition from verified preview to editor to published page.
const fixture = zipSync({
  'public/__capture/page-1.html': strToU8(
    '<!doctype html><html><head><link rel="stylesheet" href="/scene.css">' +
      '<script src="/scene.js" defer></script></head><body>' +
      '<header><strong>Original author</strong></header>' +
      '<main id="scene"><h1><span>Original </span><span>headline</span></h1>' +
      '<p class="note">Studio notes</p><a href="mailto:old@example.org">old@example.org</a><div class="pulse"></div>' +
      '<button>Animate</button><picture><source srcset="/cover.svg"><img src="/cover.svg" alt="Cover" width="100" height="100"></picture></main></body></html>',
  ),
  'public/cover.svg': strToU8(
    '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="orange"/></svg>',
  ),
  'public/scene.css': strToU8(
    'body{background:#121c28;color:white;padding:2rem}' +
      '#scene{border-left:7px solid #649de2;padding:1rem}' +
      '.pulse{width:24px;height:24px;background:orange;animation:travel 2s infinite alternate}' +
      '@keyframes travel{to{transform:translateX(32px)}}',
  ),
  'public/scene.js': strToU8(
    'const scene=document.querySelector("#scene");scene.dataset.mount=crypto.randomUUID();' +
      'scene.dataset.taps=0;scene.querySelector("button").onclick=()=>scene.dataset.taps++;',
  ),
  'TOUR.md': strToU8('- https://studio.example/ → / · Interactive capture'),
  'quality.json': strToU8(JSON.stringify({ summary: { build: 'passed' } })),
})

async function expectText(locator, value) {
  await locator.filter({ hasText: value }).waitFor()
  assert.equal(await locator.textContent(), value)
}
function playback(page) {
  return page.frameLocator('iframe[title="Personalized website"]')
}
async function checkScene(frame, headline, note) {
  await expectText(frame.locator('header strong'), 'Morgan Lane')
  await expectText(frame.locator('#scene h1'), headline)
  await expectText(frame.locator('#scene .note'), note)
  assert.equal(await frame.locator('#scene h1 span').count(), 2)
  assert.equal(await frame.locator('#scene .note *').count(), 0)
  return frame.locator('#scene').evaluate((scene) => {
    const pulse = scene.querySelector('.pulse')
    return {
      mount: scene.dataset.mount,
      taps: scene.dataset.taps,
      animated:
        getComputedStyle(pulse).animationName === 'travel' &&
        pulse.getAnimations()[0]?.playState === 'running',
    }
  })
}

test(
  'retained clone edits its running DOM, persists private edits, publishes and revokes an isolated site',
  { timeout: 60000 },
  async (t) => {
    const work = join(import.meta.dirname, 'work')
    await mkdir(work, { recursive: true })
    const directory = await mkdtemp(join(work, 'studio-playback-'))
    const file = 'animated.zip'
    const zip = join(directory, file)
    let studio, browser
    const server = createServer((req, res) => {
      if (req.url === '/local/history') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        return res.end(
          JSON.stringify([{ mode: 'interactive', host: 'studio.example', file, created: Date.now() }]),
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
    await writeFile(zip, fixture)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port
    const headers = { origin, 'x-studio': '1' }
    const api = origin + '/studio/api/'
    let matches = 0
    studio = createStudio({
      origin,
      directory,
      resolveArchive(name) {
        assert.equal(name, file)
        return zip
      },
      async mapper({ text, elements }) {
        matches++
        const [name, headline] = text.split('\n')
        const author = elements.find((el) => el.tag === 'strong')
        const title = elements.find((el) => el.tag === 'h1')
        const contact = elements.find((el) => el.tag === 'a')
        return {
          fields: { name, headline, email: 'writer@example.org' },
          bindings: { [author.id]: 'name', [title.id]: 'headline', [contact.id]: 'email' },
        }
      },
    })
    browser = await launchBrowser()
    const owner = await browser.newPage()
    const visitor = await browser.newPage({ viewport: { width: 390, height: 780 } })
    const errors = []
    for (const page of [owner, visitor]) {
      page.setDefaultTimeout(12000)
      page.on('pageerror', (err) => errors.push(err.message))
    }
    await owner.goto(origin + '/studio?clone=' + file)
    await owner.waitForSelector('#upload', { timeout: 24000 })
    await owner.setInputFiles('#file', {
      name: 'cv.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Morgan Lane\nDesigner\nPrivate referee'),
    })
    await owner.click('#create')
    await owner.waitForSelector('#complete')
    const scene = playback(owner)
    const first = await checkScene(scene, 'Designer', 'Studio notes')
    assert.ok(first.animated && first.mount)
    assert.equal(first.taps, '0')
    await scene.locator('button').click()
    await owner.click('#compare')
    await owner.locator('#clonePreview').waitFor()
    await owner.click('#compare')
    await expectText(scene.locator('a'), 'writer@example.org')
    assert.equal(await scene.locator('a').getAttribute('href'), '#')
    // The retained copy must work even after the original download disappears.
    await unlink(zip)

    await owner.click('#editPortfolio')
    await scene.locator('html[data-normie-editing]').waitFor({ state: 'attached' })
    await scene.locator('h1').click()
    await owner.waitForFunction(() => document.activeElement?.name === 'headline')
    const title = 'Interaction designer'
    const note = 'Local notes <em>only</em>'
    await owner.fill('[name="headline"]', title)
    await expectText(scene.locator('h1'), title)
    await scene.locator('.note').click()
    await owner.waitForFunction(() => document.querySelector('#replacement').value === 'Studio notes')
    await owner.fill('#replacement', note)
    assert.deepEqual(await checkScene(scene, title, note), { ...first, taps: '1' })
    await owner.click('#revertCopy')
    await expectText(scene.locator('.note'), 'Studio notes')
    await owner.fill('#replacement', note)
    assert.deepEqual(await checkScene(scene, title, note), { ...first, taps: '1' })
    await scene.locator('img').click()
    await owner.selectOption('#imageField', 'hide')
    await scene.locator('img').waitFor({ state: 'hidden' })
    await owner.click('#undo')
    await scene.locator('img').waitFor()
    await owner.selectOption('#imageField', 'portrait')
    await owner
      .locator('#profile input[type=file]')
      .first()
      .setInputFiles({
        name: 'portrait.png',
        mimeType: 'image/png',
        buffer: await scene.locator('h1').screenshot(),
      })
    await scene.locator('img[alt="Morgan Lane"]').waitFor()
    assert.equal(await scene.locator('source').getAttribute('srcset'), null)
    await owner.selectOption('#imageField', '')
    await scene.locator('img[alt="Cover"]').waitFor()
    assert.equal(await scene.locator('source').getAttribute('srcset'), '/cover.svg')
    await owner.selectOption('#imageField', 'portrait')
    await owner.click('#publish')
    await owner.click('#confirm')
    await owner.waitForSelector('#published:visible')
    const url = await owner.getAttribute('#published', 'href')
    assert.equal(url, origin + '/p/morgan-lane')

    const me = await (await owner.request.get(api + 'me', { headers })).json()
    assert.equal(me.remaining, 9)
    assert.equal(me.site.project.clone, true)
    assert.deepEqual(Object.values(me.site.project.edits), [note])
    const project = me.site.project
    const other = await (await visitor.request.get(api + 'me', { headers })).json()
    assert.notEqual(other.owner, me.owner)
    assert.equal(other.site, null)
    assert.equal(other.remaining, 10)
    assert.equal(
      (await visitor.request.post(api + 'play', { headers, data: { id: project.generation } })).status(),
      404,
    )
    assert.equal(
      (
        await visitor.request.post(api + 'publish', {
          headers,
          data: { slug: 'other-copy', version: null, project },
        })
      ).status(),
      409,
    )
    assert.equal((await visitor.goto(url)).status(), 200)
    assert.doesNotMatch(await visitor.content(), /Private referee/)
    const publicScene = playback(visitor)
    const live = await checkScene(publicScene, title, note)
    assert.ok(live.animated && live.mount !== first.mount)
    const sceneBox = await visitor.locator('iframe').boundingBox()
    const profileBox = await visitor.locator('.profile').boundingBox()
    assert.ok(sceneBox.y + sceneBox.height <= profileBox.y, 'profile cannot obscure mobile scene controls')
    await publicScene.locator('img[alt="Morgan Lane"][src^="data:image/jpeg"]').waitFor()
    await publicScene.locator('button').click()
    assert.equal(await publicScene.locator('#scene').getAttribute('data-taps'), '1')
    await publicScene.locator('a').click()
    await visitor.locator('a[href="mailto:writer@example.org"]').waitFor()
    await visitor.keyboard.press('Escape')
    await visitor.locator('.veil').waitFor({ state: 'hidden' })

    // Reopen from the stored publication without a local draft or another AI call.
    await owner.evaluate(() => localStorage.clear())
    await owner.reload()
    const reopened = await checkScene(playback(owner), title, note)
    assert.ok(reopened.animated && reopened.mount !== first.mount)
    assert.equal(matches, 1)
    await owner.click('#publish')
    owner.once('dialog', (dialog) => dialog.accept())
    await owner.click('#remove')
    await owner.waitForSelector('#share', { state: 'hidden' })
    assert.equal((await visitor.request.get(url)).status(), 404)
    assert.deepEqual(errors, [])
  },
)
