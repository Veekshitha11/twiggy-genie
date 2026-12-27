import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import express from 'express'
import { accounts } from '../server/auth.js'

test('authentication boundaries with disposable accounts', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec('CREATE SCHEMA twiggy')
  await db.exec(await readFile(new URL('../server/auth.sql', import.meta.url), 'utf8'))
  async function start(pool) {
    const server = express().use(express.json(), accounts(pool)).listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => server.close())
    return async (path, body, status, headers = {}) => {
      const res = await fetch('http://127.0.0.1:' + server.address().port + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body)
      })
      assert.equal(res.status, status, path)
      assert.equal(res.headers.get('cache-control'), 'no-store')
      const cookie = res.headers.get('set-cookie')
      const data = await res.json()
      if (status >= 400) {
        assert.equal(cookie, null)
        assert.equal(data.token, undefined)
      }
      return { cookie, data }
    }
  }
  const signup = '/auth/signup'
  const login = '/auth/login'
  const creds = { email: 'learner@example.test', password: 'Test-only-12' }
  const form = { ...creds, profile: { city: 'Delhi', diet: 'veg', address: 'Test Street' } }
  const invalid = await start(db)
  for (const [name, patch] of Object.entries({
    'missing email': { email: undefined },
    'invalid email': { email: 'bad' },
    'empty password': { password: '' },
    '11 characters': { password: 'a'.repeat(11) },
    '257 characters': { password: 'a'.repeat(257) },
    'blank address': { profile: { ...form.profile, address: '   ' } },
    'missing address': { profile: { ...form.profile, address: undefined } },
    'missing profile': { profile: undefined },
    'unsupported city': { profile: { ...form.profile, city: 'Unknown' } },
    'unknown field': { extra: true }
  })) {
    await t.test('reject signup with ' + name, () => invalid(signup, { ...form, ...patch }, 400))
  }
  await t.test('invalid signups save no users', async () => {
    assert.equal((await db.query('SELECT * FROM twiggy.users')).rows.length, 0)
  })
  const call = await start(db)
  let first, second
  await t.test('12-character password, normalized email, protected session cookie', async () => {
    first = await call(signup, { ...form, email: ' Learner@Example.Test ' }, 200)
    assert.match(first.cookie, /HttpOnly/)
    assert.match(first.cookie, /SameSite=Strict/)
    assert.match(first.cookie, /Max-Age=86400/)
    assert.equal(first.cookie.includes('; Secure'), process.env.NODE_ENV === 'production')
    const user = (await db.query('SELECT email,password_hash FROM twiggy.users')).rows[0]
    assert.equal(user.email, creds.email)
    assert.match(user.password_hash, /^[a-f0-9]{64}:[a-f0-9]{128}$/)
    const row = (await db.query('SELECT token_hash FROM twiggy.sessions')).rows[0]
    assert.notEqual(row.token_hash, first.data.token)
  })
  await t.test('normalized duplicate email', () => call(signup, form, 409))
  await t.test('short login password', () => call(login, { ...creds, password: 'short' }, 400))
  await t.test('wrong password and unknown email give the same response', async () => {
    const bad = await call(login, { ...creds, password: 'Wrong-only-12' }, 401)
    const unknown = await call(login, { ...creds, email: 'other@example.test' }, 401)
    assert.equal(bad.data.error, 'Incorrect email or password.')
    assert.deepEqual(unknown.data, bad.data)
    assert.equal((await db.query('SELECT * FROM twiggy.sessions')).rows.length, 1)
  })
  await t.test('fresh login creates a separate session', async () => {
    second = await call(login, creds, 200)
    assert.notEqual(first.data.token, second.data.token)
  })
  await t.test('cookie restores profile, logout revokes only that session', async () => {
    const headers = { Cookie: first.cookie.split(';')[0] }
    assert.equal((await call('/profile', undefined, 200, headers)).data.city, 'Delhi')
    await call('/profile', undefined, 401, { ...headers, Authorization: 'Bearer invalid' })
    const out = await call('/auth/logout', {}, 200, headers)
    assert.match(out.cookie, /^twiggy=;/)
    await call('/profile', undefined, 401, headers)
    await call('/auth/logout', {}, 401, headers)
    await call('/profile', undefined, 200, { Cookie: second.cookie.split(';')[0] })
  })
  await t.test('256-character password accepted', async () => {
    const long = { email: 'long@example.test', password: 'z'.repeat(256) }
    await call(signup, { ...form, ...long }, 200)
    await call(login, long, 200)
  })
  await t.test('reject cross-site and non-JSON submissions', async () => {
    await call(login, creds, 403, { 'Sec-Fetch-Site': 'cross-site' })
    await call(login, creds, 403, { 'Content-Type': 'text/plain' })
  })
  await t.test('missing database returns service unavailable', async () => {
    const offline = await start(null)
    await offline(login, creds, 503)
  })
  await t.test('signup and login share the 12-request limit', async () => {
    const limited = await start(db)
    for (let i = 0; i < 12; i++) await limited(i % 2 ? signup : login, {}, 400)
    await limited(login, {}, 429)
  })
})
