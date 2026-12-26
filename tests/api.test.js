import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { app } from '../server/app.js'

test('health and catalog summary over HTTP', async t => {
  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  const health = await fetch(url + '/api/health')
  assert.deepEqual(await health.json(), { status: 'ok' })
  const cities = await (await fetch(url + '/api/catalog/summary')).json()
  assert.equal(cities.length, 6)
  assert.equal(cities.reduce((sum, c) => sum + c.restaurants, 0), 120)
  assert.equal(cities.reduce((sum, c) => sum + c.dishes, 0), 3000)
})
