import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import express from 'express'
import { accounts } from '../server/auth.js'
import { orders, statusAt } from '../server/orders.js'
import { seed } from '../server/catalog.js'

test('simulator progresses every 30 seconds', () => {
  assert.deepEqual(
    [0, 30, 60, 90, 120, 500].map((s) => statusAt({ placed_at: 0 }, s * 1000)),
    [
      'PLACED',
      'ACCEPTED',
      'PREPARING',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
      'DELIVERED',
    ],
  )
})

test('cart guardrails, confirmation binding, ownership and cancellation', async (t) => {
  const db = new PGlite()
  t.after(() => db.close())
  await seed(db)
  for (const file of ['auth', 'orders'])
    await db.exec(
      await readFile(
        new URL('../server/' + file + '.sql', import.meta.url),
        'utf8',
      ),
    )
  const pool = {
    query: db.query.bind(db),
    connect: async () => ({ query: db.query.bind(db), release() {} }),
  }
  const server = express()
    .use(express.json(), accounts(pool), orders(pool))
    .listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const url = 'http://127.0.0.1:' + server.address().port
  let token
  async function call(
    path,
    body,
    status = 200,
    method = body ? 'POST' : 'GET',
  ) {
    const r = await fetch(url + path, {
      method,
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + token,
      },
      body: JSON.stringify(body),
    })
    const value = await r.json()
    assert.equal(r.status, status, path + ' ' + (value.error ?? ''))
    return value
  }
  const profile = {
    city: 'Bengaluru',
    diet: 'veg',
    budget: 3000,
    allergens: ['gluten'],
  }
  const a = (await call('/eval/token', profile)).token
  const b = (await call('/eval/token', profile)).token
  token = a
  for (const dish_id of ['D0002', 'D0003', 'D0301', 'D0501'])
    await call('/cart/items', { dish_id }, 409)
  const dish_id = 'D0001'
  await call('/cart/items', { dish_id, quantity: -1 }, 400)
  await call('/cart/items', { dish_id, quantity: 9 }, 409)
  assert.equal((await call('/cart/items', { dish_id })).total, 343)
  await call('/cart/items', { dish_id: 'D0026' }, 409)
  await call('/orders', {}, 400)
  const preview = async () => ({
    confirmation_id: (await call('/orders/preview', {})).confirmation_id,
  })
  const old = await preview()
  await call('/cart/items/' + dish_id, { quantity: 2 }, 200, 'PUT')
  await call('/orders', old, 409)
  const expired = await preview()
  await db.exec("UPDATE twiggy.carts SET expires_at=now()-interval '1 minute'")
  await call('/orders', expired, 409)
  const changed = await preview()
  await call('/profile', { ...profile, address: 'New address' }, 200, 'PUT')
  await call('/orders', changed, 409)
  const closed = await preview()
  await db.exec("UPDATE twiggy.restaurants SET is_open=false WHERE id='R001'")
  await call('/orders', closed, 409)
  await db.exec("UPDATE twiggy.restaurants SET is_open=true WHERE id='R001'")
  const valid = await preview()
  token = b
  assert.equal((await call('/cart')).total, 0)
  await call('/cart/items', { dish_id, quantity: 2 })
  await call('/orders', valid, 409)
  token = a
  const order = await call('/orders', valid)
  assert.equal(order.total, 686)
  assert.equal((await call('/cart')).items.length, 0)
  await call('/orders', valid, 409)
  const path = '/orders/' + order.order_id
  token = b
  await call(path, undefined, 404)
  await call(path + '/cancel', {}, 409)
  token = a
  assert.equal((await call(path + '/cancel', {})).status, 'CANCELLED')
  await call('/cart/items', { dish_id, quantity: 7 })
  const one = await preview()
  const two = await call('/orders', one)
  assert.equal(two.second_check, true)
  assert.equal((await call('/orders')).length, 1)
  await call('/orders', one, 409)
  const big = await call('/orders', { confirmation_id: two.confirmation_id })
  assert.equal(big.total, 2401)
  await db.exec("UPDATE twiggy.orders SET placed_at=now()-interval '3 minutes'")
  await call('/orders/' + big.order_id + '/cancel', {}, 409)
  assert.equal((await call('/orders/' + big.order_id)).status, 'DELIVERED')
  token = b
  await call('/cart/items/' + dish_id, { quantity: 0 }, 200, 'PUT')
  await call('/orders/preview', {}, 409)
})
