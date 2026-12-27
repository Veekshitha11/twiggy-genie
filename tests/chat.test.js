import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from '../scripts/fixture.js'
test('Genie uses MCP, isolates consent, edits quantities, swaps and confirms twice', async (t) => {
  const lab = await fixture()
  t.after(() => lab.close())
  const profile = {
    diet: 'veg',
    city: 'Bengaluru',
    budget: 5000,
    allergens: ['peanut'],
  }
  const a = await lab.user(profile),
    b = await lab.user(profile)
  assert.equal((await a.send('make it two')).kind, 'clarify')
  const start = await a.send('spicy dosa')
  assert.equal(start.kind, 'preview')
  assert.ok(start.events.some((e) => e.name === 'get_menu'))
  assert.equal((await b.send('yes')).kind, 'clarify')
  const changed = await a.send('make it two')
  assert.equal(changed.cart.items[0].quantity, 2)
  const swap = await a.send('swap it for something less spicy')
  assert.equal(swap.kind, 'preview')
  assert.notEqual(swap.cart.items[0].dish_id, start.cart.items[0].dish_id)
  assert.equal((await a.send('no')).kind, 'declined')
  assert.equal((await a.send('yes')).kind, 'clarify')
  await a.send('clear cart')
  const big = await a.send('order 10 dosas')
  assert.equal(big.cart.requires_second_confirmation, true)
  assert.equal((await a.send('yes')).cart.second_check, true)
  assert.equal((await a.send('yes')).kind, 'ordered')
  assert.equal((await a.send('yes')).kind, 'clarify')
  assert.equal((await a.send('track order')).order.status, 'PLACED')
  assert.equal((await a.send('my usual')).kind, 'preview')
  assert.equal((await a.send('cancel order')).kind, 'clarify')
  assert.equal((await a.send('cancel order')).order.status, 'CANCELLED')
})
