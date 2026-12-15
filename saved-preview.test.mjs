import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { launchBrowser } from './browser.mjs'

test('saved preview links play the archive and reconnect once when the local session expires', async (t) => {
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(7500)
  const errors = []
  const expiredNavigations = []
  page.on('pageerror', (err) => errors.push(err.message))
  const origin = 'http://editor.invalid'
  const base = 'http://preview.invalid'
  const quality = {
    frames: [{ name: 'page-1-390', group: 1, similarity: 0 }],
    warnings: ['No visible content detected at page-1-390'],
    missing: [],
    errors: [],
    repairs: [],
    external: [],
    review: true,
  }
  const record = {
    file: 'sample.zip',
    host: 'sample.invalid',
    mode: 'interactive',
    created: Date.now(),
    bytes: 1234,
  }
  const history = [
    { ...record, quality },
    { ...record, file: 'second.zip' },
    { ...record, mode: 'static', file: 'static.zip' },
  ]
  const html = readFileSync(new URL('./builder.html', import.meta.url))
  let opened = 0,
    expired = 0,
    still = false
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url()),
      path = url.pathname
    if (url.origin === base) {
      const key = Number(url.searchParams.get('preview'))
      if (key <= expired) expiredNavigations.push(key)
      return route.fulfill({ contentType: 'text/html', body: '<p>Captured ' + path + ' ' + key + '</p>' })
    }
    if (path === '/local/history') return route.fulfill({ json: history })
    if (path === '/local/preview') {
      const action = url.searchParams.get('action')
      if (action === 'open')
        return route.fulfill({
          json: { key: String(++opened), base, pages: ['/', '/page-2'], code: [], interactive: true, still },
        })
      if (action === 'keep' && Number(url.searchParams.get('key')) <= expired)
        return route.fulfill({ status: 410, json: { error: 'Preview expired.' } })
      return route.fulfill({ json: { ok: true } })
    }
    if (['/start', '/dashboard', '/result'].includes(path))
      return route.fulfill({ contentType: 'text/html', body: html })
    if (['/builder.js', '/preview.js', '/intro.js', '/builder.css', '/preview.css'].includes(path))
      return route.fulfill({
        contentType: path.endsWith('js') ? 'text/javascript' : 'text/css',
        body: readFileSync(new URL('.' + path, import.meta.url)),
      })
    return route.abort()
  })
  for (const route of ['/start', '/dashboard']) {
    await page.goto(origin + route)
    await page.locator('.entry').first().waitFor()
    assert.equal(await page.locator('.entryActions .editDesign').count(), 2)
    assert.equal(
      await page.locator('.entryActions .editDesign').first().getAttribute('href'),
      '/studio?clone=sample.zip&edit=1',
    )
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  }
  const checkFrame = async (text) => {
    await page.frameLocator('#viewport iframe').getByText(text, { exact: true }).waitFor()
    await page
      .locator('#previewState')
      .filter({ hasText: /Saved build|Interactive preview|Saved still/ })
      .waitFor()
    assert.equal(await page.isVisible('#referenceImage'), false)
  }
  await page.locator('.entryActions a').first().click()
  await checkFrame('Captured / 1')
  assert.equal(await page.locator('#useClone').getAttribute('href'), '/studio?templates=1')
  assert.match(await page.locator('#useClone').innerText(), /Browse portfolio templates/i)
  assert.equal(await page.locator('#editDesign').evaluate((a) => a.search), '?clone=sample.zip&edit=1')
  await page.selectOption('#pagePicker', '/page-2')
  await checkFrame('Captured /page-2 1')
  expired = 1
  await page.click('#refresh')
  await checkFrame('Captured /page-2 2')
  expired = 2
  still = true
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await checkFrame('Captured /page-2 3')
  await page.locator('#previewState').filter({ hasText: 'Saved still' }).waitFor()
  expired = 4
  await page.click('#refresh')
  await page.locator('#launch').filter({ hasText: 'Retry' }).waitFor()
  assert.equal(opened, 4)
  // Cached keys are checked before navigation. Here even the replacement
  // key expired during navigation, so the load handler must offer a retry.
  assert.deepEqual(expiredNavigations, [4])
  await page.goto(origin + '/result?file=second.zip')
  await page.locator('#launch').waitFor()
  assert.equal(await page.locator('#viewport iframe').count(), 0)
  assert.deepEqual(errors, [])
})
