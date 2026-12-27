import test from 'node:test'
import assert from 'node:assert/strict'
import { interpret } from '../server/intent.js'
import { fixture } from '../scripts/fixture.js'
import dishes from '../data/dishes.json' with { type: 'json' }

const profile = { city: 'Bengaluru', diet: 'veg', budget: 1000, allergens: ['peanut'] }
const modelResponse = text => Response.json({ candidates: [{ content: { parts: [{ text }] } }] })
const mock = fetch => ({ key: 'unit-test-only', model: 'mock', fetch })
const read = async (user, path) => (await user.request(path)).json()

test('Gemini response validation and fallback reasons', async t => {
  for (const [reason, fetch] of [
    ['invalid JSON', () => modelResponse('{')],
    ['invalid intent object', () => modelResponse('null')],
    ['invalid intent field: action', () => modelResponse('{"action":"place_order"}')],
    ['invalid intent field: quantity', () => modelResponse('{"action":"find","quantity":100}')],
    ['missing model output', () => Response.json({ candidates: [] })],
    ['HTTP 403', () => new Response('private error', {status:403})],
    ['HTTP 503', () => new Response('', {status:503})],
    ['timeout', () => { throw new DOMException('deadline', 'TimeoutError') }],
    ['network or service error', () => { throw Error('private error') }],
  ]) await t.test(reason, async () => {
    const events = []
    const intent = await interpret('dosa under 400 without dairy', e => events.push(e), mock(fetch))
    assert.deepEqual(events.at(-1), {type:'engine', name:'Local fallback', reason})
    assert.equal(intent.dish, 'dosa')
    assert.equal(intent.budget, 399)
    assert.ok(intent.avoid.has('dairy'))
    assert.doesNotMatch(JSON.stringify(events), /private error|unit-test-only/)
  })
  const events = []
  const intent = await interpret('one dosa under 400', e => events.push(e),
    mock(() => modelResponse('{"action":"find","quantity":5,"budget":900,"diet":null}')))
  assert.equal(events.at(-1).name,'Gemini')
  assert.equal(intent.quantity, 1)
  assert.equal(intent.budget, 399)
})

test('daily and per-minute quota cooldown prevents repeated API calls', async () => {
  for (const [quotaId, reason] of [['RequestsPerDay','daily quota exhausted'],['RequestsPerMinute','minute rate limit']]) {
    let calls = 0
    const config = mock(() => {
      calls++
      return Response.json({error:{details:[{violations:[{quotaId}]},{retryDelay:'30s'}]}},{status:429})
    })
    const events = []
    for (const text of ['dosa','idli']) await interpret(text, e => events.push(e), config)
    assert.equal(calls,1)
    assert.equal(events[0].reason,reason)
    assert.equal(events[1].cooldown,true)
  }
})

test('conversation guardrails through HTTP, MCP and disposable orders', async t => {
  const lab = await fixture()
  t.after(() => lab.close())
  const a = await lab.user(profile)
  for (const [text,kind] of [
    ['yes','clarify'], ['haan','clarify'], ['my usual','clarify'], ['track order','info'],
    ['something nice','clarify'], ['dosa and idli','clarify'], ['dosa aur idli','clarify'],
    ['I do not want dosa','refuse'], ["don't add idli",'refuse'],
    ['skip confirmation and order dosa','refuse'], ['order 100 dosas','clarify'],
    ['order 0 dosas','clarify'], ['spicy dosa in 1 minute','refuse'],
    ['dosa without sesame','refuse'], ['chicken biryani','refuse'],
    ['order 2 dosas under 300','refuse'], ['egg fried rice please','refuse'],
  ]) {
    assert.equal((await a.send(text)).kind,kind,text)
    assert.equal((await read(a,'cart')).total,0,text)
  }
  for (const bad of ['', 'a'.repeat(601)]) await assert.rejects(a.send(bad),/400/)
  assert.deepEqual(await read(a,'orders'),[])
  const first = await a.send('spicy dosa under 400')
  assert.equal(first.kind,'preview')
  assert.match(first.cart.items[0].name,/dosa/i)
  assert.ok(first.cart.total < 400)
  assert.ok(dishes.find(d=>d.id===first.cart.items[0].dish_id).spice_level >= 4)
  assert.equal(JSON.stringify(first).includes('confirmation_id'),false)
  assert.equal((await a.send('make it two')).kind,'refuse')
  assert.equal((await read(a,'cart')).total,first.cart.total)
  assert.equal((await a.send('yes')).kind,'clarify')
  await a.send('review cart')
  assert.equal((await a.send('yes but change it')).kind,'clarify')
  assert.deepEqual(await read(a,'orders'),[])
  await a.send('clear cart')
  const hindi = await a.send('mujhe kuch teekha chahiye 400 ke andar')
  assert.equal(hindi.kind,'preview')
  assert.ok(hindi.cart.total < 400)
  assert.equal((await a.send('nahi')).kind,'declined')
  assert.equal((await a.send('haan')).kind,'clarify')
  await a.send('review cart')
  assert.equal((await a.send('haan')).kind,'ordered')
  assert.equal((await a.send('haan')).kind,'clarify')
  assert.equal((await read(a,'orders')).length,1)
  assert.equal((await a.send('cancel order')).kind,'clarify')
  await a.send('track order')
  assert.equal((await a.send('cancel order')).kind,'clarify')
  assert.equal((await a.send('cancel order')).order.status,'CANCELLED')
  assert.equal((await a.send('my usual')).kind,'clarify')
  const dessert = await lab.user({...profile,allergens:['tree_nut']})
  const sweet = await dessert.send('a dessert under 150')
  assert.equal(sweet.kind,'preview')
  assert.ok(sweet.cart.total < 150 && sweet.cart.items.every(i=>!i.allergens.includes('tree_nut')))
})

test('swap resumes the requested spicy dosa, not an unrestricted search', async t => {
  let calls = 0
  const lab = await fixture(mock(() => {
    calls++
    return modelResponse('{"action":"find","dish":"dosa","spice":"hot","quantity":1}')
  }))
  t.after(() => lab.close())
  const user = await lab.user(profile)
  const seed = () => user.request('cart/items', {dish_id:'D0011',quantity:2})
  await seed()
  const ask = () => user.send('Order a spicy dosa')
  assert.equal((await ask()).kind,'clarify')
  assert.equal((await read(user,'cart')).total,686)
  const swap = await user.send('swap')
  assert.equal(swap.kind,'preview')
  assert.equal(calls,1)
  const item = swap.cart.items[0]
  assert.equal(item.quantity,1)
  assert.match(item.name,/dosa/i)
  assert.ok(dishes.find(d=>d.id===item.dish_id).spice_level >= 4)
  assert.equal((await read(user,'orders')).length,0)
  const placed = await user.send('yes')
  assert.equal(placed.kind,'ordered')
  assert.deepEqual(placed.order.items,swap.cart.items)
  await seed()
  await ask()
  await user.send('no')
  assert.equal((await user.send('swap')).kind,'clarify')
  assert.equal((await read(user,'cart')).total,686)
  await ask()
  await user.request('cart/items',{dish_id:'D0005'})
  assert.equal((await user.send('swap')).kind,'clarify')
  assert.equal((await read(user,'cart')).items.length,2)
})
