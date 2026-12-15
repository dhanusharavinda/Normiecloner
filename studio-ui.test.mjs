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
