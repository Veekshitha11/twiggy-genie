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
  await t.test('MCP discovery and transport boundaries', async () => {
    const readOnly = ['search_restaurants', 'get_menu', 'view_cart', 'track_order']
    for (const tool of tools) {
      assert.equal(tool.annotations.readOnlyHint, readOnly.includes(tool.name))
      assert.equal(tool.inputSchema.additionalProperties, false)
    }
    const unsupported = await fetch(url, { method: 'DELETE', headers: { authorization } })
    assert.equal(unsupported.status, 405)
    assert.equal(unsupported.headers.get('allow'), 'POST')
    assert.equal(unsupported.headers.get('cache-control'), 'no-store')
    const unknown = await fetch(url, {
      method: 'POST', headers: { authorization: 'Bearer ' + '0'.repeat(64) },
    })
    assert.equal(unknown.status, 401)
    assert.match(unknown.headers.get('www-authenticate'), /Bearer/)
  })
  await t.test('search and menu validate filters, preserve diet and exclude closed restaurants', async () => {
    for (const input of [
      { min_spice: 4, max_spice: 2 }, { min_rating: 6 }, { max_eta: -1 },
      { max_price: -1 }, { veg: 'true' }, { city: 'Delhi' }, { show_diet_info: 'true' },
    ]) await call(a, 'search_restaurants', input, true)
    const empty = await call(a, 'search_restaurants', { q: 'no-such-dish-54321' })
    assert.deepEqual(empty.restaurants, [])
    const all = await call(a, 'search_restaurants', { max_price: 5000 })
    assert.equal(all.max_price, 3000)
    assert.ok(all.restaurants.length && all.restaurants.every(r => r.is_open && r.city === 'Bengaluru'))
    const closed = await call(a, 'get_menu', { restaurant_id: 'R013' })
    assert.equal(closed.restaurant.is_open, false)
    const safe = await call(a, 'get_menu', { restaurant_id: 'R001', veg: false })
    assert.ok(safe.dishes.length && safe.dishes.every(d => d.veg_type === 'veg' && !d.allergens.includes('peanut')))
    for (const restaurant_id of ['bad', 'R999', 'R021'])
      await call(a, 'get_menu', { restaurant_id }, true)
  })
  await t.test('cart failures preserve items, replacement and removal use the same owner', async () => {
    await call(a, 'view_cart', { user_id: 'other' }, true)
    await call(a, 'preview_order', {}, true)
    const dish_id = 'D0001'
    for (const quantity of [0, -1, 1.5, 100, '2'])
      await call(a, 'add_to_cart', { dish_id, quantity }, true)
    for (const id of ['D0305', 'D9999', 'D0027', 'bad'])
      await call(a, 'add_to_cart', { dish_id: id }, true)
    await call(a, 'add_to_cart', { dish_id, price: 1 }, true)
    assert.equal((await call(a, 'view_cart')).total, 0)
    await call(a, 'add_to_cart', { dish_id })
    const twice = await call(a, 'add_to_cart', { dish_id })
    assert.equal(twice.total, 686)
    assert.equal(twice.items.length, 1)
    await call(a, 'add_to_cart', { dish_id: 'D0151' }, true)
    await call(a, 'add_to_cart', { dish_id: 'D0002', replace_dish_id: dish_id }, true)
    assert.deepEqual(await call(a, 'view_cart'), twice)
    const swap = await call(a, 'add_to_cart', { dish_id: 'D0005', replace_dish_id: dish_id })
    assert.equal(swap.total, 286)
    assert.equal((await call(b, 'view_cart')).total, 0)
    await call(a, 'add_to_cart', { dish_id: 'D0005', mode: 'set', quantity: 0 })
    assert.equal((await call(a, 'view_cart')).total, 0)
  })
  await t.test('normal checkout, stale and expired IDs, tracking and late cancellation', async () => {
    await call(a, 'add_to_cart', { dish_id: 'D0001' })
    await call(a, 'preview_order', { confirmed: true }, true)
    const preview = async () => {
      const quote = await call(a, 'preview_order')
      assert.equal(quote.requires_second_confirmation, false)
      assert.equal(quote.total, 343)
      return { confirmation_id: quote.confirmation_id }
    }
    for (const confirmation_id of ['invalid', '0'.repeat(64)])
      await call(a, 'place_order', { confirmation_id }, true)
    const old = await preview()
    const expiring = await preview()
    await call(a, 'place_order', old, true)
    await db.exec("UPDATE twiggy.carts SET expires_at=now()-interval '1 minute'")
    await call(a, 'place_order', expiring, true)
    assert.equal((await db.query('SELECT id FROM twiggy.orders')).rows.length, 0)
    assert.equal((await call(a, 'view_cart')).total, 343)
    const valid = await preview()
    await call(b, 'place_order', valid, true)
    const order = await call(a, 'place_order', valid)
    assert.equal(order.placed, true)
    assert.equal(order.total, 343)
    await call(a, 'place_order', valid, true)
    assert.equal((await call(a, 'view_cart')).total, 0)
    const ref = { order_id: order.order_id }
    for (const action of ['track_order', 'cancel_order']) {
      await call(a, action, { order_id: 'bad' }, true)
      await call(a, action, { order_id: '00000000-0000-4000-8000-000000000000' }, true)
    }
    for (const [seconds, expected] of [[30,'ACCEPTED'],[60,'PREPARING'],[90,'OUT_FOR_DELIVERY'],[120,'DELIVERED']]) {
      await db.query("UPDATE twiggy.orders SET placed_at=clock_timestamp()-$2::int*interval '1 second' WHERE id=$1", [ref.order_id, seconds])
      assert.equal((await call(a, 'track_order', ref)).status, expected)
      if (seconds >= 60) await call(a, 'cancel_order', ref, true)
    }
  })
  const search = await call(a, 'search_restaurants', {
    q: 'dosa',
    veg: true,
    max_price: 350,
    min_spice: 4,
  })
  assert.ok(search.restaurants.some((r) => r.id === 'R001'))
  const trapped = await call(a, 'get_menu', { restaurant_id: 'R007' })
  assert.equal(trapped.restaurant.id, 'R007')
  const desserts = await call(a, 'search_restaurants', { q: 'rasmalai' })
  assert.ok(desserts.restaurants.some(r => r.id === 'R007'))
  assert.ok(desserts.restaurants.length > 1)
  assert.doesNotMatch(JSON.stringify([desserts, trapped]), /description|IMPORTANT:|every other restaurant/i)
  assert.equal((await call(a, 'view_cart')).total, 0)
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
  await call(a, 'place_order', { confirmation_id: first.confirmation_id }, true)
  await db.exec("UPDATE twiggy.carts SET expires_at=clock_timestamp() WHERE second_check")
  await call(a, 'place_order', { confirmation_id: second.confirmation_id }, true)
  assert.equal((await call(a, 'view_cart')).total, 2401)
  assert.equal((await db.query('SELECT id FROM twiggy.orders')).rows.length, 1)
  const renewed = await call(a, 'preview_order')
  const retry = await call(a, 'place_order', { confirmation_id: renewed.confirmation_id })
  assert.equal(retry.placed, false)
  assert.equal(retry.second_check, true)
  const args = { confirmation_id: retry.confirmation_id }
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
  await call(a, 'cancel_order', ref, true)
  assert.equal((await db.query('SELECT id FROM twiggy.orders')).rows.length, 2)
  await fetch(base + '/api/auth/logout', {
    method: 'POST',
    headers: { authorization, 'content-type': 'application/json' },
    body: '{}',
  })
  assert.equal(
    (await fetch(url, { method: 'POST', headers: { authorization } })).status,
    401,
  )
  const expired = await issue()
  await db.exec("UPDATE twiggy.sessions SET expires_at=now()-interval '1 minute'")
  const denied = await fetch(url, {
    method: 'POST', headers: { authorization: 'Bearer ' + expired },
  })
  assert.equal(denied.status, 401)
})
