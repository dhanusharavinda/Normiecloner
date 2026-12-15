import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { studioProvider } from './studio-provider.mjs'
import { withoutOpenAIKey } from './browser.mjs'

test('OpenAI wins over explicit local inference and provider metadata never serializes the key', async () => {
  const env = { OPENAI_API_KEY: 'synthetic-credential', NORMIE_OLLAMA_MODEL: 'offline' }
  const config = studioProvider(false, env)
  assert.equal(config.id, 'openai')
  assert.equal((await config.options()).apiKey, env.OPENAI_API_KEY)
  assert.deepEqual(JSON.parse(JSON.stringify(config)), { id: 'openai' })
  assert.equal(studioProvider(true, env).id, 'openai')
  assert.equal(studioProvider(false, {}).id, '')
  assert.equal(studioProvider(true, {}).id, '')
  assert.equal(studioProvider(false, { NORMIE_OLLAMA_MODEL: 'offline' }).id, 'ollama')
  assert.deepEqual(withoutOpenAIKey({ ...env, openai_api_key: 'synthetic' }), {
    NORMIE_OLLAMA_MODEL: 'offline',
  })
})

test('hosted mode ignores desktop keys and an unreadable desktop key never triggers local inference', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'normie-key-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const folder = join(root, 'Normie')
  await mkdir(folder)
  const env = { LOCALAPPDATA: root }
  assert.equal(studioProvider(false, env).id, '')
  await writeFile(join(folder, 'openai.dpapi'), 'unreadable-test-data')
  assert.equal(studioProvider(true, env).id, '')
  if (process.platform === 'win32') {
    const config = studioProvider(false, { ...env, NORMIE_OLLAMA_MODEL: 'offline' })
    assert.equal(config.id, 'openai')
    await assert.rejects(config.options(), (error) => {
      assert.equal(error.status, 503)
      assert.doesNotMatch(error.message, /unreadable-test-data|powershell/i)
      return true
    })
  }
})
