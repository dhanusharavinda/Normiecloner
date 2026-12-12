import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import path from 'node:path'

process.env.TMP = process.env.TEMP = path.resolve('work')
const url = 'http://127.0.0.1:' + (process.argv[2] || 4177)
const browser = await chromium.launch({ channel: 'msedge' })
try {
  const history = await (await fetch(url + '/local/history')).json()
  const recent = history.filter((item) => item.quality).slice(0, 4)
  for (const width of [1440, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 950 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    async function checkWidth() {
      await page.evaluate(() => document.fonts.ready)
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    await page.goto(url + '/start')
    await page.locator('#form').waitFor()
    await checkWidth()
    await page.locator('#guideBtn').click()
    assert(await page.locator('dialog').isVisible())
    await page.keyboard.press('Escape')
    await page.locator('#theme').click()
    await page.reload()
    await page.locator('#form').waitFor()
    assert(await page.locator('html.dark').count())
    await page.locator('#theme').click()
    await page.locator('#searchBtn').click()
    await page.locator('#query').fill('nonexistent.test')
    await checkWidth()
    for (const item of recent) {
      await page.goto(url + '/result?file=' + encodeURIComponent(item.file))
      if (item === recent[0]) {
        await page.locator('[data-view="code"]').click()
        await page.locator('#sourcePicker').selectOption('package.json')
        await page.waitForFunction(() =>
          document.querySelector('#sourceText').textContent.includes('"dependencies"'),
        )
        await page.locator('[data-view="compare"]').click()
        await page.waitForFunction(
          () => [...document.querySelectorAll('#pairs img')].filter((i) => i.naturalWidth > 0).length === 2,
        )
        await checkWidth()
        await page.locator('[data-view="live"]').click()
        await page.locator('[data-width="768"]').click()
        assert.equal(await page.locator('[data-width="768"]').getAttribute('aria-pressed'), 'true')
      }
      await page.locator('.qview summary').click({ timeout: 6500 })
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll('.qimages img')].filter((img) => img.naturalWidth > 0).length === 3,
        null,
        { timeout: 6000 },
      )
      await checkWidth()
      assert((await page.locator('#get').getAttribute('href')).endsWith(item.file))
      await page.locator('.qview select').selectOption('page-1-390')
      await page.waitForFunction(
        () => [...document.querySelectorAll('.qimages img')].every((img) => img.naturalWidth === 390),
        null,
        { timeout: 5000 },
      )
    }
    assert.deepEqual(errors, [])
    await page.close()
    console.log('Passed at ' + width + 'px with ' + recent.length + ' reports')
  }
} finally {
  await browser.close()
}
