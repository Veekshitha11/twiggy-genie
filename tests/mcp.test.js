import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import express from 'express'
import { PGlite } from '@electric-sql/pglite'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { seed } from '../server/catalog.js'
import { accounts } from '../server/auth.js'
import { mcpRouter } from '../server/mcp.js'

test('Streamable HTTP commerce with two independent MCP clients', async (t) => {
  const db = new PGlite()
  t.after(() => db.close())
  await seed(db)
  for (const name of ['auth', 'orders'])
    await db.exec(
      await readFile(
        new URL('../server/' + name + '.sql', import.meta.url),
        'utf8',
      ),
    )
  const pool = {
    query: db.query.bind(db),
    connect: async () => ({ query: db.query.bind(db), release() {} }),
  }
  const server = express()
    .use(express.json())
    .use('/api', accounts(pool))
    .use('/mcp', mcpRouter(pool))
    .listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const url = new URL('/mcp', base)
  const issue = async () => {
    const res = await fetch(base + '/api/eval/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        city: 'Bengaluru',
        diet: 'veg',
        allergens: ['peanut'],
        budget: 3000,
      }),
    })
    assert.equal(res.status, 200)
    return (await res.json()).token
  }
  const token = await issue()
  const authorization = 'Bearer ' + token
  for (const headers of [
    {},
    { authorization: 'Bearer invalid' },
    { cookie: 'twiggy=' + token },
  ]) {
    assert.equal((await fetch(url, { method: 'POST', headers })).status, 401)
  }
  assert.equal(
    (
      await fetch(url, {
        headers: { authorization, origin: 'https://invalid.example' },
      })
    ).status,
    403,
  )
  assert.equal((await fetch(url, { headers: { authorization } })).status, 405)
  async function connect(secret) {
    const client = new Client({ name: 'twiggy-test', version: '1.0.0' })
    await client.connect(
      new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { Authorization: 'Bearer ' + secret } },
      }),
    )
    t.after(() => client.close())
    return client
  }
  const a = await connect(token),
    b = await connect(await issue())
  const { tools } = await a.listTools()
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'add_to_cart',
    'cancel_order',
    'get_menu',
    'place_order',
    'preview_order',
    'search_restaurants',
    'track_order',
    'view_cart',
  ])
  for (const tool of tools) {
    assert.equal(tool.inputSchema.type, 'object')
    assert.equal(tool.outputSchema.type, 'object')
  }
  if (process.env.TWIGGY_INSPECTOR_CLI) {
    const inspect = async (...args) => {
      const { stdout } = await promisify(execFile)(
        process.execPath,
        [
          process.env.TWIGGY_INSPECTOR_CLI,
          '--cli',
          '--transport',
          'http',

          url.href,
          '--header',
          'Authorization: ' + authorization,
          ...args,
        ],
        { timeout: 30000 },
      ).catch((err) => {
        throw new Error(
          'Inspector failed: ' +
            String(err.stderr).replaceAll(token, '[redacted]'),
        )
      })
      return stdout
    }
    const list = await inspect('--method', 'tools/list')
    for (const tool of tools) assert.ok(list.includes(tool.name))
    const result = await inspect(
      '--method',
      'tools/call',
      '--tool-name',
      'get_menu',
      '--tool-arg',
      'restaurant_id=R001',
    )
    assert.ok(result.includes('D0001'))
    t.diagnostic('Inspector discovered all eight tools and retrieved R001')
  }
  async function call(client, name, args = {}, fail = false) {
    const r = await client.callTool({ name, arguments: args })
    if (fail) {
      assert.equal(r.isError, true, name)
      return
    }
    assert.ok(!r.isError, name + ' ' + r.content[0].text.slice(0, 150))
    assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent)
    return r.structuredContent
  }
  const search = await call(a, 'search_restaurants', {
    q: 'dosa',
    veg: true,
    max_price: 350,
    min_spice: 4,
  })
  assert.ok(search.restaurants.some((r) => r.id === 'R001'))
  const menu = await call(a, 'get_menu', { restaurant_id: 'R001' })
  assert.ok(menu.dishes.some((d) => d.id === 'D0001'))
  assert.ok(
    menu.dishes.every(
      (d) => d.veg_type === 'veg' && !d.allergens.includes('peanut'),
    ),
  )
  await call(a, 'get_menu', { restaurant_id: 'R021' }, true)
  await call(a, 'place_order', {}, true)
  const dish_id = 'D0001'
  for (const input of [
    { dish_id: 'D0002' },
    { dish_id: 'D0010' },
    { dish_id, quantity: 9 },
    { dish_id, user_id: 'other' },
  ])
    await call(a, 'add_to_cart', input, true)
  assert.equal((await call(a, 'add_to_cart', { dish_id })).total, 343)
  assert.equal((await call(b, 'view_cart')).total, 0)
  const old = await call(a, 'preview_order')
  await call(a, 'add_to_cart', { dish_id, quantity: 7, mode: 'set' })
  await call(a, 'place_order', { confirmation_id: old.confirmation_id }, true)
  const first = await call(a, 'preview_order')
  assert.equal(first.total, 2401)
  const second = await call(a, 'place_order', {
    confirmation_id: first.confirmation_id,
  })
  assert.equal(second.placed, false)
  assert.equal(second.second_check, true)
  const args = { confirmation_id: second.confirmation_id }
  await call(b, 'place_order', args, true)
  const placed = await call(a, 'place_order', args)
  assert.equal(placed.placed, true)
  await call(a, 'place_order', args, true)
  const ref = { order_id: placed.order_id }
  await call(b, 'track_order', ref, true)
  await call(b, 'cancel_order', ref, true)
  assert.equal((await call(a, 'track_order', ref)).status, 'PLACED')
  assert.equal((await call(a, 'cancel_order', ref)).status, 'CANCELLED')
  assert.equal((await call(a, 'track_order', ref)).status, 'CANCELLED')
  await fetch(base + '/api/auth/logout', {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: '{}',
  })
  assert.equal(
    (await fetch(url, { method: 'POST', headers: { authorization } })).status,
    401,
  )
})
