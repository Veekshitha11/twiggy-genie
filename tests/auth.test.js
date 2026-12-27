import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import express from 'express'
import { accounts } from '../server/auth.js'

test('account lifecycle, evaluation isolation and token expiry', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec('CREATE SCHEMA twiggy')
  await db.exec(await readFile(new URL('../server/auth.sql', import.meta.url),'utf8'))
  const server = express().use(express.json(), accounts(db)).listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(() => server.close())
  async function call(path, body, token, status = 200) {
    const headers = { 'Content-Type': 'application/json' }
    if (token) headers.Authorization = 'Bearer ' + token
    const response = await fetch('http://127.0.0.1:' + server.address().port + path, {
      method: !body ? 'GET' : path === '/profile' ? 'PUT' : 'POST',
      headers, body: JSON.stringify(body)
    })
    assert.equal(response.status, status, path)
    return response.json()
  }
  const profile = { city:'Pune', diet:'veg', budget:500, allergens:['peanut'] }
  const creds = { email:'test@example.org', password:'example-only-9274' }
  await call('/profile', undefined, null, 401)
  const a = await call('/auth/signup', { ...creds, profile: { ...profile, address: 'Test Street' } })
  await call('/auth/signup', { ...creds, profile: { ...profile, address: 'Test Street' } }, null, 409)
  await call('/auth/login', { ...creds,password:'incorrect-password' }, null, 401)
  const b = await call('/eval/token', profile)
  const c = await call('/eval/token', profile)
  assert.notEqual(b.token,c.token)
  const edit = { ...profile, address:'Test street', diet:'jain', budget:250 }
  await call('/profile', edit, a.token)
  await call('/profile', { ...edit, user_id:'someone' }, b.token, 400)
  await call('/profile', { ...edit, budget:-1 }, b.token, 400)
  assert.deepEqual(await call('/profile', undefined, b.token), { ...profile,address:'' })
  await call('/auth/logout', {}, a.token)
  await call('/profile', undefined, a.token, 401)
  const session = await call('/auth/login', creds)
  assert.deepEqual(await call('/profile', undefined, session.token), edit)
  await db.exec("UPDATE twiggy.sessions SET expires_at=now()-interval '1 hour'")
  await call('/profile', undefined, session.token, 401)
})
