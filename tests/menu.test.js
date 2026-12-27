import test from 'node:test'
import assert from 'node:assert/strict'
import { groupMenu } from '../web/groupMenu.js'
import dishes from '../data/dishes.json' with { type: 'json' }
test('menu combines sizes, preserves price and safety differences, collapses only two identical options', () => {
  const groups = groupMenu(dishes)
  assert.equal(groups.flatMap((g) => g.options).length, 2998)
  const upma = groups.find(
    (g) => g.name === 'Rava Upma' && g.options[0].restaurant_id === 'R001',
  )
  for (const id of ['D0003', 'D0004'])
    assert.ok(upma.options.some((x) => x.id === id))
  assert.equal(
    groupMenu([dishes[0], { ...dishes[0], allergens: ['egg'] }]).length,
    2,
  )
  assert.equal(dishes.length, 3000)
})
