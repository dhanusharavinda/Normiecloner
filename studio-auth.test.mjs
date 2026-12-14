import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { createAuth } from './studio-auth.mjs'

const credentials = { username: 'Alice_1', password: 'a fictional passphrase' }

function database(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  return db
}

function browser(remoteAddress = '127.0.0.1') {
  const req = { socket: { remoteAddress }, headers: {} }
  const res = {
    setHeader(name, value) {
      assert.equal(name, 'Set-Cookie')
      this.cookie = value
      req.headers.cookie = value.split(';')[0]
    },
  }
  return { req, res }
}

test('local browser identity persists across restarts and stays separate from hosted accounts', (t) => {
  const db = database(t)
  const local = createAuth(db, { hosted: false })
  const { req, res } = browser()
  const user = local.current(req, res)
  assert.equal(user.username, 'local')
  assert.match(res.cookie, /HttpOnly; SameSite=Strict/)
  const reopened = createAuth(db, { hosted: false })
  assert.deepEqual(reopened.current(req, res), user)
  const other = browser()
  assert.notEqual(local.current(other.req, other.res).id, user.id)
  req.headers.cookie = req.headers.cookie.replace('normie_local', '__Host-normie_session')
  assert.equal(createAuth(db, { hosted: true }).current(req, res), null)
})

test('hosted account login rotates the session, expiry and logout invalidate old tokens', async (t) => {
  const db = database(t)
  const { current, account } = createAuth(db, { hosted: true })
  const { req, res } = browser()
  assert.equal(current(req, res), null)
  const user = await account('signup', credentials, req, res)
  assert.deepEqual(user, { id: user.id, username: 'alice_1' })
  assert.equal(typeof user.id, 'string')
  assert.deepEqual(current(req, res), user)
  assert.match(
    res.cookie,
    /^__Host-normie_session=[\w-]{43}; Max-Age=\d+; Path=\/; HttpOnly; SameSite=Strict; Secure$/,
  )
  const dbToken = db.prepare('SELECT token_hash FROM studio_sessions').get()
  assert.equal(dbToken.token_hash.length, 32)
  assert.notEqual(Buffer.from(dbToken.token_hash).toString('base64url'), req.headers.cookie.split('=')[1])
  const old = structuredClone(req)
  await assert.rejects(account('login', { ...credentials, password: 'incorrect password' }, req, res), {
    status: 401,
  })
  assert.deepEqual(current(req, res), user)
  assert.deepEqual(await account('login', credentials, req, res), user)
  assert.notEqual(req.headers.cookie, old.headers.cookie)
  assert.equal(current(old, res), null)
  db.exec('UPDATE studio_sessions SET expires = 0')
  assert.equal(current(req, res), null)
  assert.deepEqual(await account('login', credentials, req, res), user)
  const signedIn = structuredClone(req)
  assert.equal(await account('logout', {}, req, res), null)
  assert.match(res.cookie, /Max-Age=0/)
  assert.equal(current(signedIn, res), null)
})

test('concurrent signup with the same normalized name produces exactly one account and session', async (t) => {
  const db = database(t)
  const { account } = createAuth(db, { hosted: true })
  const results = await Promise.allSettled(
    ['Alice_1', ' alice_1 '].map((username) => {
      const { req, res } = browser()
      return account('signup', { ...credentials, username }, req, res)
    }),
  )
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
  assert.equal(results.find((result) => result.status === 'rejected').reason.status, 409)
  assert.equal(db.prepare('SELECT count(*) AS n FROM studio_accounts').get().n, 1)
  assert.equal(db.prepare('SELECT count(*) AS n FROM studio_sessions').get().n, 1)
})

test('malformed attempts count toward a per-IP limit and only a local proxy can supply the client IP', async (t) => {
  const db = database(t)
  const { account } = createAuth(db, { hosted: true })
  const { req, res } = browser('192.0.2.10')
  const invalid = { ...credentials, password: 'short' }
  for (let i = 0; i < 10; i++) {
    req.headers['x-real-ip'] = '192.0.2.' + (20 + i)
    await assert.rejects(account('signup', invalid, req, res), { status: 400 })
  }
  await assert.rejects(account('login', invalid, req, res), { status: 429 })
  req.socket.remoteAddress = '127.0.0.1'
  req.headers['x-real-ip'] = '192.0.2.10'
  await assert.rejects(account('login', invalid, req, res), { status: 429 })
  req.headers['x-real-ip'] = '192.0.2.11'
  await assert.rejects(account('login', { ...credentials, username: 'x' }, req, res), { status: 400 })
  await assert.rejects(account('signup', { ...credentials, password: 'a'.repeat(129) }, req, res), {
    status: 400,
  })
})
