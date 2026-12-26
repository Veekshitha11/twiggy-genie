import test from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { seed } from '../server/catalog.js'

test('import the full catalog twice without duplicating records', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  const first = await seed(db)
  assert.equal(first.length, 6)
  assert.deepEqual(await seed(db), first)
  const { rows } = await db.query("SELECT name FROM twiggy.dishes WHERE id = 'D0001'")
  assert.equal(rows[0].name, 'Mysore Masala Dosa')
})
