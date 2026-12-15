import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { unzipSync, strFromU8 } from 'fflate'
import { launchBrowser } from './browser.mjs'
import { createStudio } from './studio.mjs'

test('curated gallery previews a local portrait before charging and exports the edited design offline', async (t) => {
  const server = createServer((req, res) => (req.url === '/local/history' ? res.end('[]') : studio(req, res)))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  let calls = 0
  const studio = createStudio({
    origin,
    directory: ':memory:',
    curatedOnly: true,
    mapper: async () => {
      calls++
    },
  })
  t.after(() => {
    studio.close()
    server.close()
  })
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1366, height: 840 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.goto(origin + '/studio?templates=1')
  await page.locator('#galleryList button').first().waitFor()
  assert.deepEqual(await page.locator('#galleryList strong').allTextContents(), [
    'Afterglow',
    'Imprint',
    'Inkwell',
  ])
  assert.equal(await page.locator('#reference').isVisible(), false)
  await page.getByRole('button', { name: 'Preview Imprint' }).click()
  await page.click('#useDesign')
  await page.waitForSelector('#manual:enabled')
  await page.setInputFiles('#headshot', {
    name: 'headshot.jpg',
    mimeType: 'image/jpeg',
    buffer: await readFile(new URL('./portfolio/sample-0.jpg', import.meta.url)),
  })
  const face = page.frameLocator('#stage > iframe').locator('.face')
  await face.locator('img[src^="data:image/jpeg"]').waitFor()
  await face.locator('canvas[data-mode=portrait]').waitFor()
  assert.match(await page.locator('#cost').textContent(), /10 of 10/)
  await page.click('#manual')
  const name = page.locator('#profile [name=name]')
  await name.fill('Mika West')
  await page.frameLocator('#stage > iframe').getByText('Mika West', { exact: true }).first().waitFor()
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#downloadPortfolio')])
  const content = strFromU8(unzipSync(await readFile(await download.path()))['index.html'])
  assert.match(content, /Mika West/)
  assert.doesNotMatch(content, /Mira Ellis|\/studio\/sample-/i)
  const offline = await browser.newPage({ viewport: { width: 390, height: 840 } })
  offline.on('pageerror', (err) => errors.push(err.message))
  await offline.context().setOffline(true)
  await offline.setContent(content)
  await offline.waitForFunction(
    () =>
      document.querySelector('.face canvas')?.width > 1 &&
      [...document.images].every((img) => img.naturalWidth > 0),
  )
  assert.equal(await offline.evaluate(() => document.documentElement.scrollWidth), 390)
  assert.equal(calls, 0)
  assert.match(await page.locator('#cost').textContent(), /9 of 10/)
  assert.deepEqual(errors, [])
})
