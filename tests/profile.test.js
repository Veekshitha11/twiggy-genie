import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import express from 'express'
import { accounts } from '../server/auth.js'
import { restaurants } from '../server/restaurants.js'
import { seed } from '../server/catalog.js'

test('profile updates and personalized browsing', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await seed(db)
  await db.exec(await readFile(new URL('../server/auth.sql', import.meta.url), 'utf8'))
  const server = express().use(express.json(), accounts(db))
    .use('/restaurants', restaurants(db)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  async function request(path, token, body, expected = 200) {
    const headers = { 'Content-Type': 'application/json' }
    if (token) headers.Authorization = 'Bearer ' + token
    const response = await fetch('http://127.0.0.1:' + server.address().port + path, {
      method: !body ? 'GET' : path === '/profile' ? 'PUT' : 'POST',
      headers, body: JSON.stringify(body)
    })
    assert.equal(response.status, expected, path)
    return response.json()
  }
  const initial = { city: 'Delhi', diet: 'veg' }
  const issue = async () => (await request('/eval/token', null, initial)).token
  const a = await issue(), b = await issue()
  const get = () => request('/profile', a)
  const defaults = { ...initial, address: '', budget: 500, allergens: [] }
  const saved = { city: 'Pune', diet: 'jain', address: 'Test Street',
    allergens: ['peanut', 'dairy'], budget: 350, delivery: { lat: 18.52, lng: 73.85 } }
  const put = (patch, status) => request('/profile', a, { ...saved, ...patch }, status)
  await t.test('defaults and signed-out update', async () => {
    assert.deepEqual(await get(), defaults)
    await request('/profile', null, saved, 401)
  })
  await t.test('normalize allergens and address, persist and isolate updates', async () => {
    assert.deepEqual(await put({ address: ' Test Street ', allergens: [' Peanut ', 'PEANUT', 'Dairy'] }), saved)
    assert.deepEqual(await get(), saved)
    assert.deepEqual(await request('/profile', b), defaults)
    const result = await request('/restaurants', a)
    assert.equal(result.city, saved.city)
    assert.equal(result.eta_basis, 'delivery_pin')
    assert.equal(result.max_price, 350)
  })
  for (const [name, patch] of Object.entries({
    emptyAddress: {address:''}, spaces: {address:'   '}, missingAddress: {address:undefined}, zero: {budget:0}, negative: {budget:-1}, decimal: {budget:1.5}, excessive: {budget:1000001},
    city: {city:'Unknown'}, diet: {diet:'Unknown'}, address: {address:'x'.repeat(301)},
    partial: {delivery:{lat:10}}, latitude: {delivery:{lat:91,lng:0}},
    longitude: {delivery:{lat:0,lng:-181}}, emptyLabel: {allergens:[' ']},
    longLabel: {allergens:['a'.repeat(61)]}, tooMany: {allergens:Array(41).fill('soy')},
    extraField: {user_id:'someone'}
  })) await t.test('reject ' + name + ' without overwriting saved values', async () => {
    await put(patch, 400)
    assert.deepEqual(await get(), saved)
  })
  await t.test('inclusive boundaries, all diets and clearing coordinates', async () => {
    for (const diet of ['veg','jain','eggetarian','nonveg']) {
      await put({ diet, budget: 1, delivery: { lat: -90, lng: 180 } })
      assert.equal((await get()).diet, diet)
    }
    await put({ delivery: undefined, budget:1000000, address:'x'.repeat(300), allergens:[] })
    assert.equal((await get()).delivery, undefined)
    assert.equal((await request('/restaurants', a)).eta_basis, 'city_estimate')
  })
  await t.test('unknown allergen hides results until corrected', async () => {
    await put({ allergens:['unknown-label'] })
    const result = await request('/restaurants', a)
    assert.match(result.warning, /Cannot check/)
    assert.deepEqual(result.restaurants, [])
    await put({ diet:'nonveg', allergens:[] })
    assert.ok((await request('/restaurants', a)).restaurants.length)
  })
  const venues = JSON.parse(await readFile(new URL('../data/restaurants.json', import.meta.url)))
  const dishes = JSON.parse(await readFile(new URL('../data/dishes.json', import.meta.url)))
  const ids = rows => rows.map(r => r.id).sort()
  const eligible = {
    veg: d => d.veg_type === 'veg' && !d.allergens.includes('egg'),
    jain: d => eligible.veg(d) && d.jain_friendly === true,
    eggetarian: d => ['veg','egg'].includes(d.veg_type),
    nonveg: () => true
  }
  const cities = ['Bengaluru','Chennai','Delhi','Hyderabad','Mumbai','Pune']
  for (const city of cities) {
    const open = venues.filter(v => v.city === city && v.is_open)
    for (const [diet, accepts] of Object.entries(eligible)) {
      await t.test(city + ' / ' + diet, async () => {
        await put({ city, diet, allergens: [], budget: 1000000, delivery: undefined })
        const list = await request('/restaurants', a)
        assert.equal(list.city, city)
        const expected = new Map()
        for (const v of open) {
          const items = dishes.filter(d => d.restaurant_id === v.id && accepts(d))
          if (items.length) expected.set(v.id, ids(items))
        }
        assert.ok(expected.size)
        assert.deepEqual(ids(list.restaurants), [...expected.keys()].sort())
        for (const v of list.restaurants) {
          assert.equal(v.city, city)
          const menu = await request('/restaurants/' + v.id + '/menu', a)
          assert.equal(menu.restaurant.id, v.id)
          assert.equal(menu.restaurant.city, city)
          assert.equal(v.matching_dishes, expected.get(v.id).length)
          assert.deepEqual(ids(menu.dishes), expected.get(v.id))
        }
        t.diagnostic(city + ' ' + diet + ' ' + [...expected.values()].flat().length)
      })
    }
  }
  await t.test('two sessions keep independent recommendations and delivery cities', async () => {
    await put({ diet:'nonveg', allergens:[], budget:500 })
    const other = { ...defaults, address:'Other Street', budget:300, allergens:['peanut'] }
    await request('/profile', b, other)
    const [first, second] = await Promise.all([a,b].map(token => request('/restaurants', token)))
    assert.equal(first.city, 'Pune')
    assert.equal(first.max_price, 500)
    assert.equal(second.city, 'Delhi')
    assert.equal(second.max_price, 300)
    assert.ok(first.restaurants.length && second.restaurants.length)
    await request('/restaurants/' + first.restaurants[0].id + '/menu', b, undefined, 404)
    const preview = await request('/restaurants/explore/Pune', b)
    assert.equal(preview.city, 'Pune')
    assert.ok(preview.restaurants.length)
    const menu = await request('/restaurants/explore/Pune/' + preview.restaurants[0].id + '/menu', b)
    assert.ok(menu.dishes.length && menu.dishes.every(d =>
      eligible.veg(d) && d.price <= 300 && !d.allergens.includes('peanut')))
    assert.deepEqual(await request('/profile', b), other)
    assert.equal((await get()).city, 'Pune')
    assert.deepEqual((await request('/restaurants', a)), first)
  })
})
