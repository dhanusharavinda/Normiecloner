import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import { promisify } from 'node:util'
import { createQueue } from './queue.mjs'

const derive = promisify(scrypt)
const hashQueue = createQueue(2)
const hashOptions = { N: 32768, r: 8, p: 3, maxmem: 40 * 1024 * 1024 }

function failure(status, message) {
  return Object.assign(new Error(message), { status })
}

function clientAddress(req) {
  const peer = req.socket?.remoteAddress
  const proxy = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer)
  const address = req.headers['x-real-ip']
  return proxy && typeof address === 'string' && isIP(address) ? address : peer || 'unknown'
}

export function createAuth(db, { hosted, qa = false }) {
  const attempts = new Map()
  const cookie = hosted ? '__Host-normie_session' : qa ? 'normie_qa' : 'normie_local'
  const lifetime = (hosted ? 30 : 365) * 86400
  db.exec(
    'CREATE TABLE IF NOT EXISTS studio_accounts (' +
      'id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, salt BLOB NOT NULL, digest BLOB NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS studio_sessions (' +
      'token_hash BLOB PRIMARY KEY, owner TEXT NOT NULL, local INTEGER NOT NULL, expires INTEGER NOT NULL);' +
      'CREATE INDEX IF NOT EXISTS studio_sessions_expiry ON studio_sessions(expires)',
  )
  const findAccount = db.prepare('SELECT * FROM studio_accounts WHERE username = ?')
  const addAccount = db.prepare(
    'INSERT INTO studio_accounts (id, username, salt, digest) VALUES (?, ?, ?, ?) ON CONFLICT(username) DO NOTHING',
  )
  const findSession = db.prepare(
    'SELECT owner AS id, username FROM studio_sessions LEFT JOIN studio_accounts ON owner = studio_accounts.id ' +
      'WHERE token_hash = ? AND local = ? AND expires > ?',
  )
  const saveSession = db.prepare(
    'INSERT INTO studio_sessions (token_hash, owner, local, expires) VALUES (?, ?, ?, ?)',
  )
  const expireSessions = db.prepare('DELETE FROM studio_sessions WHERE expires <= ?')
  const deleteSession = db.prepare('DELETE FROM studio_sessions WHERE token_hash = ? AND local = ?')
  const local = hosted ? 0 : 1

  function rateLimit(req) {
    const now = Date.now()
    // Fixed windows are inserted in expiry order. Bound memory even under large traffic spikes.
    for (const [ip, entry] of attempts) {
      if (entry.expires > now) break
      attempts.delete(ip)
    }
    const ip = clientAddress(req)
    const entry = attempts.get(ip) || { count: 0, expires: now + 60000 }
    if (entry.count >= 10 || (!entry.count && attempts.size >= 4096)) {
      throw failure(429, 'Too many attempts. Try again in a minute.')
    }
    entry.count++
    attempts.set(ip, entry)
  }

  function tokenHash(token) {
    return createHash('sha256').update(token).digest()
  }

  function sessionHash(req) {
    const prefix = cookie + '='
    const value = req.headers.cookie
      ?.split(/;\s*/)
      .find((part) => part.startsWith(prefix))
      ?.slice(prefix.length)
    return value && /^[\w-]{43}$/.test(value) ? tokenHash(value) : null
  }

  function setCookie(res, token) {
    const attributes = '; Path=/; HttpOnly; SameSite=Strict' + (hosted ? '; Secure' : '')
    res.setHeader('Set-Cookie', cookie + '=' + token + '; Max-Age=' + (token ? lifetime : 0) + attributes)
  }

  function issue(req, res, user, credentials) {
    const token = randomBytes(32).toString('base64url')
    const previous = sessionHash(req)
    const now = Date.now()
    db.exec('BEGIN IMMEDIATE')
    try {
      if (credentials) {
        const inserted = addAccount.run(user.id, user.username, credentials.salt, credentials.digest)
        if (!inserted.changes) throw failure(409, 'Choose another username.')
      }
      expireSessions.run(now)
      if (previous) deleteSession.run(previous, local)
      saveSession.run(tokenHash(token), user.id, local, now + lifetime * 1000)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    setCookie(res, token)
    return user
  }

  function current(req, res) {
    const hash = sessionHash(req)
    const session = hash && findSession.get(hash, local, Date.now())
    if (session && (local || session.username))
      return { id: session.id, username: session.username || 'local' }
    if (hosted) return null
    return issue(req, res, { id: randomUUID(), username: 'local' })
  }

  async function account(action, body, req, res) {
    if (action === 'logout') {
      const hash = sessionHash(req)
      if (hash) deleteSession.run(hash, local)
      setCookie(res, '')
      return null
    }
    if (!hosted || !['login', 'signup'].includes(action)) throw failure(400, 'Unknown account action.')
    rateLimit(req)
    const username = typeof body?.username === 'string' ? body.username.trim().toLowerCase() : ''
    const password = body?.password
    if (!/^[a-z0-9][a-z0-9_-]{2,31}$/.test(username)) {
      throw failure(
        400,
        'Use 3 to 32 letters, numbers, underscores or hyphens. Start with a letter or number.',
      )
    }
    if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
      throw failure(400, 'Use a password with 12 to 128 characters.')
    }
    const existing = action === 'login' && findAccount.get(username)
    // Unknown users incur the same work as known users. Two hashes use about 64 MiB combined.
    const salt = existing?.salt || randomBytes(16)
    let digest
    try {
      digest = await hashQueue(() => derive(password, salt, 32, hashOptions))
    } catch {
      throw failure(429, 'Sign-in is busy. Try again shortly.')
    }
    if (action === 'signup') {
      return issue(req, res, { id: randomUUID(), username }, { salt, digest })
    }
    if (!existing || !timingSafeEqual(existing.digest, digest)) {
      throw failure(401, 'Incorrect username or password.')
    }
    return issue(req, res, { id: existing.id, username })
  }

  return { current, account }
}
