import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { launchBrowser } from './browser.mjs'
import { createStudio } from './studio.mjs'
import { cleanProject } from './portfolio/model.mjs'

test('layer edits allow bounded controls and reject unsafe, circular or oversized changes', () => {
  const project = { generation: '0'.repeat(36), clone: true }
  const verify = (layers) => cleanProject({ ...project, layers }).layers
  const example = {
    n12: { hidden: true, order: 0 },
    a0123456789ab: {
      add: { after: 'n12', tag: 'a' },
      href: 'https://example.org/project',
      style: { color: '#ff5533', lineHeight: '1.2' },
    },
  }
  assert.deepEqual(verify(example), example)
  for (const invalid of [
    { body: { hidden: true } },
    { n1: { style: { backgroundImage: 'url(https://example.org)' } } },
    { n1: { style: { fontSize: '100vw' } } },
    { n1: { style: { display: 'none' } } },
    { n1: { image: 'data:image/svg+xml,<svg/>' } },
    { n1: { video: '../draft' } },
    { n1: { href: 'javascript:void(0)' } },
    { n1: { href: 'https://someone:password@example.org/' } },
    { a0123456789ab: { add: { after: 'a0123456789ab', tag: 'p' } } },
    { a0123456789ab: { add: { after: 'n1', tag: 'script' } } },
    { n1: { text: 'x'.repeat(2001) } },
  ])
    assert.throws(() => verify(invalid))
})

test('clone image uploads use a shared limit and reject non-JPEG data', () => {
  const image = 'data:image/jpeg;base64,/9j/' + 'a'.repeat(350000)
  const project = {
    generation: '0'.repeat(36),
    clone: true,
    fields: { portrait: image },
    imageEdits: { e1: image },
  }
  assert.equal(cleanProject(project).imageEdits.e1.length, image.length)
  assert.throws(() => cleanProject({ ...project, imageEdits: { e1: image, e2: image, e3: image } }), /limit/)
  for (const value of ['data:image/svg+xml,<svg/>', 'https://other.invalid/', 9, null, {}, 'uploaded'])
    assert.throws(() => cleanProject({ ...project, imageEdits: { e1: value } }))
})

// A real saved capture. Its markup, external CSS and external script must all
// survive the transition from verified preview to editor to published page.
const fixture = zipSync({
  'public/__capture/page-1.html': strToU8(
    '<!doctype html><html><head><link rel="stylesheet" href="/scene.css">' +
      '<script src="/scene.js" defer></script></head><body>' +
      '<header><strong>Original author</strong></header>' +
      '<main id="scene"><h1><span>Original </span><span>headline</span></h1>' +
      '<p class="note">Studio notes</p><a href="mailto:old@example.org">old@example.org</a><div class="pulse"></div>' +
      '<button>Animate</button><picture><source srcset="/cover.svg" data-lazy-srcset="/cover.svg">' +
      '<img src="/cover.svg" loading="lazy" data-lazy-src="/cover.svg" alt="Cover" width="100" height="100"></picture>' +
      '<svg viewBox="1 2 80 110" width="80" height="110"><rect width="100%" height="100%" fill="purple"/></svg>' +
      '<figure style="background-image:url(/cover.svg);height:80px"><p>Gallery</p></figure>' +
      '<section aria-label="Showreel"><video muted loop></video><p>Project video</p></section>' +
      '<div class="projects"><article><h3>First film</h3><p>Editing</p></article>' +
      '<article id="spare"><h3>Second film</h3><p>Sound</p></article></div></main></body></html>',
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
async function checkLayerSliders(page, scene) {
  const controls = page.locator('#styleControls')
  const heading = scene.locator('h1')
  const original = await heading.evaluate((el) => ({
    size: parseFloat(getComputedStyle(el).fontSize),
    width: el.offsetWidth,
  }))
  const typography = controls.locator('summary').filter({ hasText: 'Typography' })
  await typography.click()
  const font = controls.locator('[data-slider=fontSize]')
  await controls.locator('[data-style=fontSize][placeholder="' + original.size + '"]').waitFor()
  assert.equal(await font.inputValue(), String(original.size))
  await font.press('ArrowRight')
  await scene.locator('h1[style*="font-size: ' + (original.size + 1) + 'px"]').waitFor()
  assert.equal(await controls.locator('[data-style=fontSize]').inputValue(), String(original.size + 1))
  await controls.getByRole('button', { name: 'Reset size (px)', exact: true }).click()
  await scene.locator('h1:not([style*="font-size"])').waitFor()
  assert.equal(await heading.evaluate((el) => parseFloat(getComputedStyle(el).fontSize)), original.size)
  await typography.click()

  const layout = controls.locator('summary').filter({ hasText: 'Size and layout' })
  await layout.click()
  const width = controls.locator('[data-style=width]')
  const slider = controls.locator('[data-slider=width]')
  await controls.locator('[data-style=width][placeholder="100"]').waitFor()
  assert.equal(await width.inputValue(), '')
  await slider.scrollIntoViewIfNeeded()
  const box = await slider.boundingBox()
  const y = box.y + box.height / 2
  const expectWidth = async (value) => {
    const selector = value ? 'h1[style*="width: ' + value + '%"]' : 'h1:not([style*="width:"])'
    await scene.locator(selector).waitFor()
    await page.waitForFunction(
      (value) => document.querySelector('#styleControls [data-slider=width]').value === (value || '100'),
      value,
    )
    assert.equal(await width.inputValue(), value)
    const pixels = await heading.evaluate((el) => el.offsetWidth)
    assert.ok(Math.abs(pixels - (original.width * Number(value || 100)) / 100) <= 1)
  }
  await page.mouse.move(box.x + box.width - 8, y)
  await page.mouse.down()
  let finalWidth
  try {
    await page.mouse.move(box.x + box.width * 0.75, y, { steps: 5 })
    const intermediate = await slider.inputValue()
    assert.ok(Number(intermediate) < 90)
    await expectWidth(intermediate)
    // Pause on the thumb past the keyboard edit coalescing interval. The
    // preview should keep rendering and one Undo must reverse the entire drag.
    await page.waitForTimeout(800)
    await page.mouse.move(box.x + box.width * 0.4, y, { steps: 5 })
    finalWidth = await slider.inputValue()
    assert.ok(Number(finalWidth) < Number(intermediate))
    await expectWidth(finalWidth)
  } finally {
    await page.mouse.up()
  }
  await page.click('#undo')
  await expectWidth('')
  await page.click('#redo')
  await expectWidth(finalWidth)
  await controls.getByRole('button', { name: 'Reset width (%)', exact: true }).click()
  await expectWidth('')
  await layout.click()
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
        const work = elements.find((el) => el.text === 'First film')
        const details = elements.find((el) => el.text === 'Editing')
        const spare = elements.find((el) => el.text === 'Second film')
        return {
          fields: { name, headline, email: 'writer@example.org', title1: 'Atlas', body1: 'A walking map' },
          bindings: {
            [author.id]: 'name',
            [title.id]: 'headline',
            [contact.id]: 'email',
            [work.id]: 'title1',
            [details.id]: 'body1',
          },
          omit: [spare.id],
          questions: [
            { field: 'profile', question: 'Which public profile should appear?' },
            { field: 'link1', question: 'Which first project URL should appear?' },
            { field: 'link2', question: 'Which second project URL should appear?' },
          ],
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
    await owner.click('#skip')
    await owner.click('#skip')
    assert.equal(await owner.innerText('#step'), 'Question 3 of 3')
    assert.equal(await owner.innerText('#next'), 'Skip and finish')
    await owner.click('#next')
    await owner.waitForSelector('#complete')
    assert.equal(matches, 1)
    const scene = playback(owner)
    const first = await checkScene(scene, 'Designer', 'Studio notes')
    await expectText(scene.locator('.projects article:first-child h3'), 'Atlas')
    await scene.locator('#spare h3[data-normie-removed]').waitFor({ state: 'attached' })
    await scene.locator('#spare p').waitFor({ state: 'hidden' })
    assert.equal(await scene.locator('#spare h3').textContent(), 'Second film')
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
    await checkLayerSliders(owner, scene)
    await scene.locator('.note').click()
    await owner.waitForFunction(() => document.querySelector('#replacement').value === 'Studio notes')
    await owner.fill('#replacement', note)
    assert.deepEqual(await checkScene(scene, title, note), { ...first, taps: '1' })
    await owner.click('#revertCopy')
    await expectText(scene.locator('.note'), 'Studio notes')
    await owner.fill('#replacement', note)
    assert.deepEqual(await checkScene(scene, title, note), { ...first, taps: '1' })
    await scene.locator('img').click()
    const replacement = {
      name: 'custom.png',
      mimeType: 'image/png',
      buffer: await scene.locator('h1').screenshot(),
    }
    await owner.setInputFiles('#imageUpload', replacement)
    await scene.locator('img[src^="data:image/jpeg"]').waitFor()
    assert.equal(await scene.locator('img').getAttribute('data-lazy-src'), null)
    assert.equal(await scene.locator('source').getAttribute('data-lazy-srcset'), null)
    await scene.locator('img').evaluate((el) => {
      el.src = '/cover.svg'
      el.closest('picture').querySelector('source').srcset = '/cover.svg'
    })
    await scene.locator('img[src^="data:image/jpeg"]').waitFor()
    assert.equal(await scene.locator('source').getAttribute('srcset'), null)
    await owner.click('#resetImage')
    await scene.locator('img[src="/cover.svg"][loading="lazy"]').waitFor()
    assert.equal(await scene.locator('img').getAttribute('data-lazy-src'), '/cover.svg')
    assert.equal(await scene.locator('source').getAttribute('data-lazy-srcset'), '/cover.svg')
    await owner.click('#undo')
    await scene.locator('img[src^="data:image/jpeg"]').waitFor()
    await owner.click('#redo')
    await scene.locator('img[src="/cover.svg"]').waitFor()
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
    await scene.locator('svg').click()
    await owner.waitForFunction(() =>
      document.querySelector('#element').selectedOptions[0].textContent.startsWith('Illustration'),
    )
    await owner.setInputFiles('#imageUpload', replacement)
    await scene.locator('svg image[href^="data:image/jpeg"]').waitFor()
    await scene.locator('svg rect').waitFor({ state: 'hidden' })
    assert.equal(await scene.locator('svg image').getAttribute('height'), '110')
    await owner.click('#resetImage')
    await scene.locator('svg rect').waitFor()
    assert.equal(await scene.locator('svg image').count(), 0)
    await scene.locator('figure').click({ position: { x: 8, y: 58 } })
    await owner.waitForFunction(() =>
      document.querySelector('#element').selectedOptions[0].textContent.startsWith('Background'),
    )
    await owner.setInputFiles('#imageUpload', replacement)
    const bg = 'figure[style*="data:image/jpeg"]'
    await scene.locator(bg).waitFor()
    await scene.locator('figure').evaluate((el) => {
      el.style.backgroundImage = 'url(/late.svg)'
    })
    await scene.locator(bg).waitFor()
    await owner.click('#resetImage')
    await scene.locator('figure[style*="cover.svg"]').waitFor()
    await owner.click('#undo')
    await scene.locator(bg).waitFor()
    // The video and its parent are outside the AI bindings. Navigate to the
    // section, remove it, restore it via the layer list, then edit its layout.
    await owner.click('#allLayers')
    const gallery = owner.locator('#layerTree .layerPick').filter({ hasText: 'Background' }).first()
    const showreel = owner.locator('#layerTree .layerPick').filter({ hasText: 'Showreel' }).first()
    await showreel.dragTo(gallery, { targetPosition: { x: 14, y: 4 } })
    await scene.locator('section + figure').waitFor()
    await owner.click('#undo')
    await scene.locator('figure + section').waitFor()
    await owner.click('[data-filter=media]')
    await owner.fill('#layerSearch', 'video')
    await owner.locator('#layerTree .layerPick').filter({ hasText: 'Video' }).first().click()
    await owner.locator('#videoChoice').waitFor()
    await owner.check('[data-video=controls]')
    await scene.locator('video[controls]').waitFor()
    await owner.click('#parentLayer')
    assert.equal(await owner.innerText('#layerTag'), '<section>')
    await owner.click('#removeLayer')
    await scene.locator('section').waitFor({ state: 'hidden' })
    await owner.click('#backLayers')
    await owner.fill('#layerSearch', '')
    await owner.click('[data-filter=hidden]')
    await owner.locator('.layerRow.isRemoved .layerPick').filter({ hasText: 'Showreel' }).click()
    await owner.click('#removeLayer')
    await scene.locator('section').waitFor()
    await owner.click('#moveEarlier')
    await scene.locator('section + figure').waitFor()
    await owner.click('#toggleAdd')
    await owner.selectOption('#addKind', 'a')
    await owner.click('#addLayer')
    await owner.waitForFunction(() => document.querySelector('#element').value.startsWith('a'))
    await owner.fill('#replacement', 'Read the case study')
    await owner.fill('#destination', 'https://example.org/work')
    await owner.locator('#styleControls summary').filter({ hasText: 'Typography' }).click()
    await owner.fill('#styleControls [data-style=fontSize]', '23')
    assert.equal(await owner.inputValue('#styleControls [data-slider=fontSize]'), '23')
    await scene.locator('section + a[data-normie-added] + figure').waitFor()
    await owner.click('#undo')
    await owner.click('#redo')
    const newLink = scene.locator('a[data-normie-added]')
    await scene.locator('a[data-normie-added][style*="23px"]').waitFor()
    assert.equal(await newLink.evaluate((el) => getComputedStyle(el).fontSize), '23px')
    await owner.click('#interact')
    await newLink.click()
    await owner.locator('.destination[href="https://example.org/work"]').waitFor()
    await owner.keyboard.press('Escape')
    await owner.click('#pick')
    await scene.locator('video').click()
    await owner.locator('#videoChoice').waitFor()
    await owner.click('#removeLayer')
    await scene.locator('video').waitFor({ state: 'hidden' })
    let activeMount = first.mount
    for (const mode of ['phone', 'desktop']) {
      await owner.click('#' + mode)
      await scene.locator('#scene:not([data-mount="' + activeMount + '"])[data-mount]').waitFor()
      const current = await checkScene(scene, title, note)
      assert.notEqual(current.mount, activeMount)
      activeMount = current.mount
      await scene.locator('video[data-normie-removed]').waitFor({ state: 'attached' })
      await scene.locator('section + a[data-normie-added][style*="23px"] + figure').waitFor()
      await expectText(newLink, 'Read the case study')
    }
    assert.equal(matches, 1)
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
    await publicScene.locator('#spare h3[data-normie-removed]').waitFor({ state: 'attached' })
    assert.ok(live.animated && live.mount !== first.mount)
    const sceneBox = await visitor.locator('iframe').boundingBox()
    const profileBox = await visitor.locator('.profile').boundingBox()
    assert.ok(sceneBox.y + sceneBox.height <= profileBox.y, 'profile cannot obscure mobile scene controls')
    await publicScene.locator('img[alt="Morgan Lane"][src^="data:image/jpeg"]').waitFor()
    await publicScene.locator(bg).waitFor()
    await publicScene.locator('button').click()
    assert.equal(await publicScene.locator('#scene').getAttribute('data-taps'), '1')
    await publicScene.locator('video').waitFor({ state: 'hidden' })
    await expectText(publicScene.locator('section + a[data-normie-added]'), 'Read the case study')
    assert.equal(
      await publicScene.locator('a[data-normie-added]').evaluate((el) => getComputedStyle(el).fontSize),
      '23px',
    )
    await publicScene.locator('a:not([data-normie-added])').click()
    await visitor.locator('a[href="mailto:writer@example.org"]').waitFor()
    await visitor.keyboard.press('Escape')
    await visitor.locator('.veil').waitFor({ state: 'hidden' })

    // Reopen from the stored publication without a local draft or another AI call.
    await owner.evaluate(() => localStorage.clear())
    await owner.reload()
    const reopened = await checkScene(playback(owner), title, note)
    await expectText(playback(owner).locator('section + a[data-normie-added]'), 'Read the case study')
    await playback(owner).locator('video').waitFor({ state: 'hidden' })
    await playback(owner).locator(bg).waitFor()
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
