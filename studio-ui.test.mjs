import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { zipSync, strToU8 } from 'fflate'
import { PNG } from 'pngjs'
import { launchBrowser } from './browser.mjs'
import { createStudio } from './studio.mjs'
import { preset } from './portfolio/model.mjs'

test(
  'hosted account recovers dropped match and publish replies and resumes editing after sign-in',
  { timeout: 60000 },
  async (t) => {
    // Loopback is a browser secure context. Emulate the HTTPS proxy's
    // upstream Origin header while retaining normal browser cookie handling.
    let studio,
      browser,
      requests = 0
    const server = createServer((req, res) => {
      if (req.headers.origin === local) req.headers.origin = origin
      return studio(req, res)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const local = 'http://127.0.0.1:' + server.address().port
    const origin = local.replace('http:', 'https:')
    studio = createStudio({
      origin,
      directory: ':memory:',
      mapper: async () => {
        requests++
        return {
          fields: { name: 'Mika Lee', headline: 'Tools for writers' },
          bindings: { e1: 'name', e3: 'headline' },
        }
      },
    })
    t.after(async () => {
      await browser?.close()
      studio.close()
      server.close()
    })
    browser = await launchBrowser()
    const page = await browser.newPage()
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    const signIn = async (action) => {
      await page.fill('#auth [name=username]', 'mika')
      await page.fill('#auth [name=password]', 'a fictional password')
      await Promise.all([page.waitForEvent('load'), page.click('#auth button[value=' + action + ']')])
      await page.locator('#logout').waitFor()
    }
    await page.goto(local + '/studio')
    await signIn('signup')
    await page.selectOption('#template', '0')
    await page.click('#prepare')
    await page.locator('#upload').waitFor()
    await page.setInputFiles('#file', {
      name: 'resume.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Mika Lee\nTools for writers'),
    })
    let lost = 0
    await page.route('**/studio/api/import', async (route) => {
      await route.fetch()
      lost++
      await route.fulfill({ status: 502, contentType: 'text/html', body: '<p>Gateway failure</p>' })
    })
    // The match has already completed when authentication expires while
    // fetching its status. Signing back in must recover the same job ID.
    await page.route(
      '**/studio/api/job?*',
      async (route) => {
        await route.fulfill({ status: 401, json: { error: 'Sign in to continue.' } })
      },
      { times: 1 },
    )
    await page.click('#create')
    await page.locator('#auth').waitFor()
    await signIn('login')
    await page.waitForSelector('#complete')
    assert.equal(lost, 1)
    assert.equal(requests, 1)
    assert.match(await page.innerText('#cost'), /9 of 10/)
    await page.click('#editPortfolio')
    await page.fill('[name=headline]', 'Edited heading')
    let published = 0
    await page.route('**/studio/api/publish', async (route) => {
      published++
      const response = await route.fetch()
      if (response.status() !== 200) return route.fulfill({ response })
      await route.fulfill({ status: 502, contentType: 'text/html', body: '<p>Lost reply</p>' })
    })
    await page.click('#publish')
    await page.evaluate(() => {
      document.querySelector('#confirm').click()
      document.querySelector('#publishForm').requestSubmit()
    })
    await page.waitForSelector('#published:visible')
    assert.equal(published, 1)
    assert.equal(await page.getAttribute('#published', 'href'), origin + '/p/mika-lee')
    await page.keyboard.press('Escape')
    await page.click('#logout')
    await page.waitForSelector('#auth')
    await page.evaluate(() => localStorage.clear())
    await signIn('login')
    await page.locator('[name=headline]').waitFor()
    assert.equal(await page.inputValue('[name=headline]'), 'Edited heading')
    await page.fill('[name=headline]', 'Private draft')
    await page.context().clearCookies()
    await page.click('#publish')
    await page.click('#confirm')
    await page.locator('#auth').waitFor()
    assert.match(await page.innerText('#authError'), /session expired/i)
    await signIn('login')
    await page.locator('[name=headline]').waitFor()
    assert.equal(await page.inputValue('[name=headline]'), 'Private draft')
    assert.equal(requests, 1)
    assert.deepEqual(errors, [])
  },
)

test('queued imports ease polling, wake on tab return and retry status without replaying the capture', async (t) => {
  let studio, browser
  const server = createServer((req, res) => studio(req, res))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  studio = createStudio({
    origin,
    directory: ':memory:',
    mapper: async () => assert.fail('unexpected match'),
  })
  t.after(async () => {
    await browser?.close()
    studio.close()
    server.close()
  })
  browser = await launchBrowser()
  const page = await browser.newPage()
  page.setDefaultTimeout(15000)
  let posts = 0,
    polls = 0
  await page.route('**/studio/api/prepare', async (route) => {
    posts++
    await route.continue()
  })
  await page.route('**/studio/api/job?*', async (route) => {
    const id = new URL(route.request().url()).searchParams.get('id')
    polls++
    if (polls === 1)
      return route.fulfill({
        json: { id, stage: 'prepare', state: 'working', status: 'Queued for capture · 96', position: 96 },
      })
    if (polls === 2)
      return route.fulfill({ status: 429, headers: { 'retry-after': '1' }, json: { error: 'Busy' } })
    return route.continue()
  })
  await page.goto(origin + '/studio')
  await page.evaluate(() => {
    const schedule = window.setTimeout
    window.delays = []
    window.setTimeout = (handler, time, ...args) => {
      if (document.querySelector('#buildStatus').textContent.includes('Queued') && time >= 600)
        window.delays.push(time)
      return schedule(handler, time, ...args)
    }
  })
  await page.selectOption('#template', '0')
  await page.click('#prepare')
  await page.waitForFunction(() => window.delays.length)
  assert.ok(await page.evaluate(() => window.delays[0] >= 5100 && window.delays[0] <= 6000))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.waitForFunction(() => window.delays.includes(1000), null, { timeout: 3000 })
  await page.locator('#upload').waitFor()
  assert.equal(posts, 1)
  assert.equal(polls, 3)
})

test(
  'verified clone, résumé and AI questions flow through the editor into a revocable site',
  { timeout: 45000 },
  async (t) => {
    let studio
    const server = createServer((req, res) => studio(req, res))
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port
    studio = createStudio({
      origin,
      directory: ':memory:',
      read: async (url) => {
        assert.equal(url, 'https://reference.example')
        return {
          host: 'reference.example',
          theme: preset(0),
          preview: PNG.sync.write(new PNG({ width: 8, height: 8 })),
          elements: [
            {
              id: 'e1',
              kind: 'text',
              tag: 'strong',
              text: 'Source author',
              section: 'header',
              size: 24,
              w: 200,
            },
            {
              id: 'e2',
              kind: 'text',
              tag: 'h1',
              text: 'Original heading',
              section: 'hero',
              size: 52,
              w: 540,
            },
          ],
        }
      },
      mapper: async ({ text, elements, answers, final }) => {
        assert.equal(elements[1].text, 'Original heading')
        assert.ok(text.includes('Ari Moss'))
        if (!final)
          return {
            questions: [
              { field: 'headline', question: 'What do you build?' },
              { field: 'profile', question: 'Is there a profile to share?' },
            ],
          }
        assert.deepEqual(
          answers.map((pair) => pair.answer),
          ['Accessible web apps', ''],
        )
        return {
          fields: { name: 'Ari Moss', headline: answers[0].answer },
          bindings: { e1: 'name', e2: 'headline' },
        }
      },
    })
    t.after(() => {
      server.close()
      studio.close()
    })
    const browser = await launchBrowser()
    t.after(() => browser.close())
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    await page.goto(origin + '/studio')
    await page.waitForSelector('#reference')
    assert.equal(await page.isVisible('#file'), false)
    await page.fill('#reference', 'reference.example')
    await page.click('#prepare')
    await page.waitForSelector('#upload')
    assert.equal(await page.isVisible('#clonePreview'), true)
    assert.match(await page.innerText('#sourceInfo'), /2 elements/)
    assert.equal(await page.locator('#create').isEnabled(), false)
    const lines = ['Ari Moss', 'Web developer', 'Skills: HTML, CSS', 'References', 'Private referee']
    const xml =
      '<w:document xmlns:w="urn:word"><w:body>' +
      lines.map((line) => '<w:p><w:r><w:t>' + line + '</w:t></w:r></w:p>').join('') +
      '</w:body></w:document>'
    await page.setInputFiles('#file', {
      name: 'cv.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: Buffer.from(zipSync({ 'word/document.xml': strToU8(xml) })),
    })
    await page.waitForFunction(() => document.querySelector('#fileName').textContent === 'cv.docx')
    await page.click('#create')
    await page.waitForSelector('#interview')
    assert.equal(await page.innerText('#prompt'), 'What do you build?')
    assert.equal(await page.isVisible('#skip'), false)
    await page.fill('#answer', 'Accessible web apps')
    await page.click('#next')
    assert.equal(await page.innerText('#prompt'), 'Is there a profile to share?')
    assert.equal(await page.innerText('#next'), 'Skip and finish')
    await page.click('#backQuestion')
    assert.equal(await page.inputValue('#answer'), 'Accessible web apps')
    await page.click('#next')
    await page.click('#next')
    await page.waitForSelector('#complete')
    assert.equal(await page.isVisible('#clonePreview'), false)
    assert.match(await page.innerText('#cost'), /9 of 10/)
    assert.equal(await page.inputValue('#resume'), '')
    assert.equal(await page.isVisible('#profile'), false)
    await page.click('#compare')
    assert.equal(await page.isVisible('#clonePreview'), true)
    await page.click('#compare')
    assert.equal(await page.isVisible('#clonePreview'), false)
    const name = page.locator('[name=name]')
    const frame = page.frameLocator('iframe')
    assert.equal(await frame.locator('h1[data-source="e2"]').textContent(), 'Accessible web apps')
    await frame.locator('h1').click()
    await name.waitFor()
    assert.equal(await name.inputValue(), 'Ari Moss')
    assert.equal(await page.evaluate(() => document.activeElement.name), 'headline')
    await page.fill('[name=headline]', 'I build local tools.')
    await name.fill('Mika Lee')
    await page.click('#undo')
    assert.equal(await name.inputValue(), 'Ari Moss')
    await page.click('#redo')
    await frame.getByText('Mika Lee').first().waitFor()
    await page.waitForFunction(() => document.querySelector('#saved').textContent.includes('Saved'))
    await page.reload()
    await name.waitFor()
    assert.equal(await name.inputValue(), 'Mika Lee')
    await page.click('#publish')
    await page.click('#confirm')
    await page.waitForSelector('#published:visible')
    const url = await page.getAttribute('#published', 'href')
    assert.equal(url, origin + '/p/mika-lee')
    const visitor = await browser.newPage({ viewport: { width: 390, height: 780 } })
    visitor.on('pageerror', (err) => errors.push(err.message))
    const response = await visitor.goto(url)
    assert.equal(response.status(), 200)
    assert.doesNotMatch(
      await visitor.content(),
      /Private referee|reference.example|studio\/api|Introduce yourself|Original heading|Source author/,
    )
    assert.equal(await visitor.locator('h1').innerText(), 'I build local tools.')
    assert(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await visitor.waitForSelector('canvas')
    await page.keyboard.press('Escape')
    await page.waitForSelector('#share', { state: 'hidden' })
    const portrait = new PNG({ width: 8, height: 8 })
    portrait.data.fill(255)
    await page.getByLabel('Portrait or cover image').setInputFiles({
      name: 'portrait.png',
      mimeType: 'image/png',
      buffer: PNG.sync.write(portrait),
    })
    await frame.locator('.hologram img').waitFor()
    await page.click('#publish')
    await page.click('#confirm')
    await page.waitForSelector('#publishForm', { state: 'hidden' })
    await visitor.reload()
    const publishedPortrait = visitor.locator('.hologram img')
    await publishedPortrait.waitFor()
    assert.ok(
      await publishedPortrait.evaluate(async (image) => {
        await image.decode()
        return image.naturalWidth > 0
      }),
    )
    assert.equal(await visitor.locator('canvas').count(), 0)
    page.once('dialog', (dialog) => dialog.accept())
    await page.click('#remove')
    await page.waitForSelector('#share', { state: 'hidden' })
    assert.equal((await visitor.request.get(url)).status(), 404)
    assert.deepEqual(errors, [])
  },
)
