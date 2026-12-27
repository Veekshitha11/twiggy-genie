import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import express from 'express'
import { accounts } from '../server/auth.js'
import { restaurants, compatible, distanceKm } from '../server/restaurants.js'
import { seed } from '../server/catalog.js'

test('diet and distance rules', () => {
  const egg = {veg_type:'egg',allergens:['egg'],jain_friendly:false}
  assert.equal(compatible(egg,'eggetarian',new Set()),true)
  assert.equal(compatible(egg,'veg',new Set()),false)
  assert.equal(compatible(egg,'nonveg',new Set(['egg'])),false)
  assert.equal(compatible({...egg,veg_type:'veg'},'jain',new Set()),false)
  assert.ok(Math.abs(distanceKm({lat:0,lng:0},{lat:0,lng:1})-111.195)<0.01)
})

test('personalized restaurant and menu endpoints', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await seed(db)
  await db.exec(await readFile(new URL('../server/auth.sql',import.meta.url),'utf8'))
  const app = express().use(express.json(),accounts(db)).use('/restaurants',restaurants(db))
  const server = app.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:'+server.address().port
  const profile = {city:'Bengaluru',diet:'veg',allergens:['peanuts'],budget:400}
  async function issue(p) {
    const response = await fetch(base+'/eval/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)})
    assert.equal(response.status,200)
    return (await response.json()).token
  }
  let token
  async function get(path='',status=200) {
    const response = await fetch(base+'/restaurants'+path,{headers:token ? {Authorization:'Bearer '+token} : {}})
    assert.equal(response.status,status,path)
    return response.json()
  }
  await t.test('search, inclusive boundaries and combined filters', async () => {
    token = await issue({city:'Bengaluru',diet:'veg',budget:1000})
    const search = async q => (await get('?q=' + encodeURIComponent(q))).restaurants
    const hits = await search('dosa')
    assert.deepEqual(await search('  DoSa  '), hits)
    assert.deepEqual(await search('no-such-dish-54321'), [])
    assert.deepEqual((await search('Chaat Hub 1')).map(r => r.id), ['R001'])
    const south = (await get('?cuisine=SoUtH')).restaurants
    assert.deepEqual(await search('South Indian'), south)
    assert.ok(south.length && south.every(r => r.cuisine === 'South Indian'))
    const venues = JSON.parse(await readFile(new URL('../data/restaurants.json',import.meta.url)))
    const items = JSON.parse(await readFile(new URL('../data/dishes.json',import.meta.url)))
    const expected = venues.filter(r => r.city === 'Bengaluru' && r.is_open).flatMap(r => {
      const matches = items.filter(d => d.restaurant_id === r.id && d.veg_type === 'veg' &&
        !d.allergens.includes('egg') && d.price <= 1000 &&
        [r.name,r.cuisine,d.name].some(name => /dosa/i.test(name)))
      return matches.length ? [[r.id,matches.map(d => d.id).sort()]] : []
    })
    assert.deepEqual(hits.map(r => r.id).sort(), expected.map(([id]) => id).sort())
    for (const [id, ids] of expected) {
      const menu = await get('/' + id + '/menu?q=dosa')
      assert.deepEqual(menu.dishes.map(d => d.id).sort(), ids)
    }
    t.diagnostic('Dosa restaurants ' + hits.map(r => r.id).join(', ') + '; South Indian ' + south.length)
    const target = async query => (await get('/R001/menu?q=Mysore%20Masala%20Dosa&' + query))
      .dishes.find(d => d.id === 'D0001')
    const dish = await target('')
    const combined = 'cuisine=south&veg=true&min_rating=4.7&max_price=343&min_spice=4&max_spice=4&max_eta=' + dish.eta_minutes
    assert.deepEqual(await target(combined), dish)
    for (const filter of ['max_price=342','min_rating=4.8','min_spice=5','max_spice=3',
      'cuisine=Chinese','max_eta=' + (dish.eta_minutes - 1)]) {
      assert.equal(await target(filter), undefined, filter)
    }
    assert.equal((await get('?q=Mysore%20Masala%20Dosa&' + combined)).restaurants
      .some(r => r.id === 'R001'), true)
    t.diagnostic('D0001 ETA ' + dish.eta_minutes)
  })
  await t.test('independent distance and ETA verification for city estimate and delivery pins', async () => {
    const venues = JSON.parse(await readFile(new URL('../data/restaurants.json',import.meta.url)))
      .filter(r => r.city === 'Bengaluru')
    const mean = key => venues.reduce((sum,r) => sum + r[key],0) / venues.length
    const rad = x => x * Math.PI / 180
    const vector = ({lat,lng}) => [Math.cos(rad(lat))*Math.cos(rad(lng)),
      Math.cos(rad(lat))*Math.sin(rad(lng)), Math.sin(rad(lat))]
    for (const delivery of [undefined, {lat:13.04221,lng:77.61355}, {lat:12.9716,lng:77.5946}]) {
      token = await issue({city:'Bengaluru',diet:'veg',budget:1000,delivery})
      const dest = vector(delivery ?? {lat:mean('lat'),lng:mean('lng')})
      const result = await get()
      assert.equal(result.eta_basis, delivery ? 'delivery_pin' : 'city_estimate')
      assert.ok(result.restaurants.length)
      let checked = 0
      for (const r of result.restaurants) {
        // Chord length on the unit sphere, independent of the production Haversine implementation.
        const chord = Math.hypot(...vector(venues.find(v => v.id === r.id)).map((x,i) => x - dest[i]))
        const km = 2 * 6371 * Math.asin(chord / 2)
        const travel = Math.ceil(km * 3)
        assert.equal(r.distance_km, Number(km.toFixed(2)))
        assert.equal(r.travel_minutes, travel)
        const {dishes} = await get('/' + r.id + '/menu')
        for (const d of dishes) assert.equal(d.eta_minutes, d.prep_minutes + travel)
        assert.equal(r.fastest_eta, Math.min(...dishes.map(d => d.eta_minutes)))
        checked += dishes.length
        if (r.id === 'R001') t.diagnostic('R001 km ' + km + ', travel ' + travel)
      }
      t.diagnostic('Dishes checked ' + checked)
    }
  })
  token = undefined
  await get('',401)
  token = await issue(profile)
  const all = await get()
  assert.equal(all.eta_basis,'city_estimate')
  assert.ok(all.restaurants.length && all.restaurants.every(r=>r.is_open && r.city===profile.city && !('description' in r)))
  assert.equal((await get('/R013/menu')).restaurant.is_open,false)
  await get('/R021/menu',404)
  await get('?max_price=-1',400)
  await get('?city=Pune',400)
  await get('?min_spice=4&max_spice=2',400)
  token = await issue({...profile,delivery:{lat:13.04221,lng:77.61355}})
  const delhi = await get('/explore/Delhi')
  assert.equal(delhi.eta_basis,'city_estimate')
  assert.ok(delhi.restaurants.length && delhi.restaurants.every(r=>r.city==='Delhi'))
  const menu = await get('/explore/Delhi/'+delhi.restaurants[0].id+'/menu')
  assert.ok(menu.dishes.length && menu.dishes.every(d=>d.veg_type==='veg' && !d.allergens.includes('peanut') && d.price<=400))
  assert.equal((await get()).city,'Bengaluru')
  await get('/explore/Unknown',404)
  const filter = '?q=dosa&cuisine=south&min_rating=4&min_spice=4&max_eta=10&max_price=600&veg=true'
  const search = await get(filter)
  assert.equal(search.eta_basis,'delivery_pin')
  assert.ok(search.restaurants.some(r=>r.id==='R001'))
  for (const r of search.restaurants) {
    const {dishes} = await get('/'+r.id+'/menu'+filter)
    assert.equal(dishes.length,r.matching_dishes)
    assert.ok(dishes.every(d=>d.price<=400 && d.veg_type==='veg' && !d.allergens.includes('peanut') &&
      d.spice_level>=4 && d.eta_minutes<=10 && d.eta_minutes===d.prep_minutes+r.travel_minutes))
  }
  assert.equal((await get('/R001/menu?q=Mysore%20Masala%20Dosa&max_price=342&max_eta=10')).dishes.some(d=>d.id==='D0001'),false)
  token = await issue({...profile,city:'Hyderabad'})
  const info = '?show_diet_info=true&q=Chicken%20Biryani'
  const standard = await get('?q=Chicken%20Biryani')
  const {outside_diet, ...orderable} = await get(info)
  assert.deepEqual(orderable, standard)
  assert.ok(outside_diet.some(d => d.name === 'Hyderabadi Chicken Biryani'))
  for (const d of outside_diet) {
    assert.deepEqual(Object.keys(d).sort(), ['category','min_price','name','restaurant'])
    assert.equal(d.category, 'Non-vegetarian')
    assert.ok(d.min_price <= profile.budget)
  }
  for (const url of ['?show_diet_info=true&q=%20', info+'&veg=true',
    info+'&max_price=1', info+'&max_eta=1', '/R004/menu'+info,
    '/explore/Delhi?show_diet_info=true&q=Kung%20Pao%20Chicken']) {
    assert.equal((await get(url)).outside_diet, undefined, url)
  }
  token = await issue({...profile,allergens:[]})
  assert.ok((await get('/explore/Delhi?show_diet_info=true&q=Kung%20Pao%20Chicken')).outside_diet.length)
  token = await issue({...profile,city:'Hyderabad',diet:'nonveg'})
  assert.equal((await get(info)).outside_diet, undefined)
  assert.ok((await get(info)).restaurants.length)
  token = await issue({...profile,city:'Hyderabad',allergens:['unsupported']})
  assert.equal((await get(info)).outside_diet, undefined)
  assert.equal((await get()).restaurants.length,0)
})
