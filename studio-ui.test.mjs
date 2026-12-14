import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { zipSync, strToU8 } from 'fflate'
import { PNG } from 'pngjs'
import { launchBrowser } from './browser.mjs'
import { createStudio } from './studio.mjs'
import { preset } from './portfolio/model.mjs'

test('URL and résumé flow through the live editor into a revocable static site', async (t) => {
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
      return { host: 'reference.example', theme: preset(0) }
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
  await page.waitForSelector('#resume')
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
  await page.fill('#reference', 'reference.example')
  await page.click('#create')
  const name = page.locator('[name=name]')
  await name.waitFor()
  assert.equal(await name.inputValue(), 'Ari Moss')
  const frame = page.frameLocator('iframe')
  await frame.locator('h1').click()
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
    /Private referee|reference.example|studio\/api|Introduce yourself/,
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
  assert.ok(await publishedPortrait.evaluate(async (image) => {
    await image.decode()
    return image.naturalWidth > 0
  }))
  assert.equal(await visitor.locator('canvas').count(), 0)
  page.once('dialog', (dialog) => dialog.accept())
  await page.click('#remove')
  await page.waitForSelector('#share', { state: 'hidden' })
  assert.equal((await visitor.request.get(url)).status(), 404)
  assert.deepEqual(errors, [])
})
