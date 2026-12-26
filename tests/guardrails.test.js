import test from 'node:test'
import assert from 'node:assert/strict'
import dishes from '../data/dishes.json' with { type: 'json' }
import restaurants from '../data/restaurants.json' with { type: 'json' }
import {
  restrictions,
  compatible,
  trustedDish,
  trustedVenue,
  needsSecondCheck,
} from '../server/guardrails.js'
import { checkout } from '../server/orders.js'

test('all seeded dishes respect each independent diet and allergen filter', () => {
  assert.equal(dishes.length, 3000)
  assert.ok(restaurants.every(trustedVenue))
  const tags = [
    'gluten',
    'egg',
    'shellfish',
    'tree_nut',
    'peanut',
    'dairy',
    'soy',
  ]
  for (const d of dishes) {
    assert.ok(trustedDish(d), d.id)
    for (const [diet, allowed] of Object.entries({
      veg: d.veg_type === 'veg',
      jain: d.veg_type === 'veg' && d.jain_friendly,
      eggetarian: d.veg_type !== 'nonveg',
      nonveg: true,
    })) {
      assert.equal(compatible(d, diet, new Set()), allowed, d.id)
      for (const tag of tags)
        assert.equal(
          compatible(d, diet, restrictions([tag])),
          allowed && !d.allergens.includes(tag),
          d.id + ' ' + tag,
        )
    }
  }
})

test('aliases, unknown labels, malformed tags and threshold boundaries', () => {
  assert.deepEqual(
    restrictions([
      ' GroundNuts ',
      'TREE-NUTS',
      'MILK',
      'soya',
      'eggs',
      'prawns',
    ]),
    new Set(['peanut', 'tree_nut', 'dairy', 'soy', 'egg', 'shellfish']),
  )
  assert.deepEqual(restrictions(['nuts']), new Set(['tree_nut', 'peanut']))
  assert.equal(compatible(dishes[0], 'veg', restrictions(['sesame'])), false)
  assert.equal(
    compatible({ ...dishes[0], allergens: null }, 'veg', new Set()),
    false,
  )
  assert.equal(compatible(dishes[0], 'unknown', new Set()), false)
  assert.equal(needsSecondCheck(2000), false)
  assert.equal(needsSecondCheck(2001), true)
})

test('shared service validates calls before opening a transaction', async () => {
  for (const input of [
    { quantity: 0 },
    { quantity: -1 },
    { quantity: 1.1 },
    { quantity: 100 },
    { quantity: '2' },
    { price: 0 },
    { user_id: 'other' },
    { override: true },
  ]) {
    await assert.rejects(
      checkout(null, 'demo', 'add', { dish_id: 'D0001', ...input }),
      { name: 'ZodError' },
    )
  }
  await assert.rejects(checkout(null, 'demo', 'place', {}), {
    name: 'ZodError',
  })
  await assert.rejects(checkout(null, 'demo', 'preview', { confirmed: true }), {
    name: 'ZodError',
  })
  await assert.rejects(
    checkout(null, 'demo', 'override'),
    /Unknown cart action/,
  )
})
