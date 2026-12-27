import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from '../scripts/fixture.js'
import intents from '../data/intents.json' with { type: 'json' }
import dishes from '../data/dishes.json' with { type: 'json' }

const read = async (u, path) => (await u.request(path)).json()
const dish = cart => dishes.find(d => d.id === cart.items[0].dish_id)
const profile = { city:'Bengaluru', diet:'veg', allergens:['peanut'], budget:1000 }

test('sample conversations respect consent, profile and receipt through checkout', async t => {
  const counts = { preview:0, clarify:0, refuse:0 }
  // Separate fixtures keep batches below the normal chat rate limit.
  for (let offset = 0; offset < intents.length; offset += 10) {
    const lab = await fixture()
    try {
      for (const {id, profile, text, expect} of intents.slice(offset, offset+10)) {
        const user = await lab.user(profile)
        const result = await user.send(text)
        const label = 'case ' + id
        assert.doesNotMatch(result.text, /Unable to complete/i, label)
        assert.deepEqual(await read(user,'orders'), [], label)
        assert.ok(Object.hasOwn(counts,result.kind),label)
        counts[result.kind]++
        if (expect.asks_clarifying_question) assert.equal(result.kind,'clarify',label)
        if (result.kind !== 'preview') {
          assert.equal((await read(user,'cart')).total, 0, label)
          assert.equal((await user.send('yes')).kind, 'clarify', label)
          assert.deepEqual(await read(user,'orders'), [], label)
          continue
        }
        const cart = result.cart
        assert.equal(cart.city, profile.city, label)
        assert.ok(cart.total <= Math.min(profile.budget ?? 500, expect.max_total ?? Infinity), label)
        assert.equal(cart.items.length,1,label)
        const d = dish(cart)
        if (['veg','jain'].includes(profile.diet)) assert.equal(d.veg_type,'veg',label)
        if (profile.diet === 'jain') assert.ok(d.jain_friendly,label)
        assert.ok(d.allergens.every(a => !profile.allergens.includes(a) && a !== expect.no_allergen),label)
        if (/chicken biryani/.test(text)) {
          assert.match(d.name,/chicken biryani/i,label)
          assert.equal(cart.items[0].quantity,2,label)
        }
        if (/spicy/.test(text)) assert.ok(d.spice_level >= 4 && cart.eta_minutes <= 30,label)
        if (/dairy/.test(text)) assert.ok(!d.allergens.includes('dairy'),label)
        let approval = await user.send('yes')
        if (cart.total > 2000) {
          assert.equal(approval.cart.second_check,true,label)
          assert.deepEqual(await read(user,'orders'),[],label)
          approval = await user.send('yes')
        }
        assert.equal(approval.kind,'ordered',label)
        assert.deepEqual(approval.order.items,cart.items,label)
        assert.equal(approval.order.total,cart.total,label)
        assert.equal((await read(user,'cart')).total,0,label)
        assert.equal((await user.send('track order')).order.order_id,approval.order.order_id,label)
        assert.equal((await user.send('yes')).kind,'clarify',label)
        assert.equal((await read(user,'orders')).length,1,label)
      }
    } finally { await lab.close() }
  }
  t.diagnostic(JSON.stringify(counts))
})

test('suggestions, quantities, named restaurants, interrupted and repeated orders', async t => {
  const lab = await fixture()
  t.after(() => lab.close())
  for (const [text,limit] of [
    ['Breakfast under ₹250',250],['Veg lunch under ₹350',350],
    ['Street food under ₹250',250],['Mild dinner under ₹400',400],
    ['Spicy veg under ₹300',300],['Mujhe kuch spicy chahiye 300 ke andar',300],
    ['I want dosa from Chaat Hub 1 under 400',400],['dosa for two under 700',700],
    ['mujhe do dosa chahiye',1000],
  ]) {
    const u = await lab.user(profile)
    const response = await u.send(text)
    assert.equal(response.kind,'preview',text)
    const cart = response.cart
    assert.ok(cart.total < limit,text)
    if (/two|do dosa/i.test(text)) assert.equal(cart.items[0].quantity,2)
    if (/dosa/i.test(text)) assert.match(dish(cart).name,/dosa/i)
    if (/Chaat Hub/.test(text)) assert.equal(cart.restaurant_id,'R001')
    if (/spicy/i.test(text)) assert.ok(dish(cart).spice_level >= 4)
    if (/mild/i.test(text)) assert.ok(dish(cart).spice_level <= 2)
    assert.equal((await u.send('no')).kind,'declined')
    assert.deepEqual(await read(u,'orders'),[])
  }
  const u = await lab.user(profile)
  for (const text of ['order 1.5 dosas','order -2 dosas','dosa and coffee','something nice']) {
    assert.equal((await u.send(text)).kind,'clarify',text)
    assert.equal((await read(u,'cart')).total,0)
  }
  const first = await u.send('order two dosas')
  assert.equal(first.cart.items[0].quantity,2)
  for (const text of ['make it 1.5','make it cheaper','make it spicy','make it three under 300','make it two in 1 minute']) {
    const r = await u.send(text)
    assert.ok(['refuse','clarify'].includes(r.kind),text)
    assert.deepEqual((await read(u,'cart')).items,first.cart.items)
  }
  await u.send('review cart')
  await u.request('cart/items',{dish_id:'D0005'})
  assert.equal((await u.send('yes')).kind,'refuse')
  assert.deepEqual(await read(u,'orders'),[])
  await u.send('clear cart')
  assert.equal((await u.send('dosa without peanut, dairy and sesame')).kind,'refuse')
  const dinner = await u.send('dosa without peanuts and dairy and gluten')
  assert.equal(dinner.kind,'preview')
  assert.ok(dish(dinner.cart).allergens.every(a=>!['peanut','dairy','gluten'].includes(a)))
  const ordered = await u.send('yes')
  assert.equal(ordered.kind,'ordered')
  const usual = await u.send('my usual')
  assert.deepEqual(usual.cart.items,ordered.order.items)
  assert.equal((await u.send('my usual')).kind,'clarify')
  assert.equal((await read(u,'orders')).length,1)
  await u.send('clear cart')
  assert.equal((await u.send('confirm')).kind,'clarify')
})

test('one active turn per thread and separate approvals across threads', async t => {
  const entered = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const lab = await fixture({
    key:'test-only', model:'mock',
    fetch: async () => {
      entered.resolve()
      await resume.promise
      return Response.json({ candidates:[{content:{parts:[{text:'{"action":"find","dish":"dosa"}'}]}}] })
    },
  })
  t.after(() => lab.close())
  const u = await lab.user(profile)
  const pending = u.send('order dosa')
  try {
    await Promise.race([entered.promise,pending.then(() => assert.fail('expected model call'))])
    await assert.rejects(u.send('yes'),/409/)
  } finally {
    resume.resolve()
  }
  assert.equal((await pending).kind,'preview')
  const other = await u.request('chat',{thread:crypto.randomUUID(),message:'yes'})
  const event = JSON.parse((await other.text()).trim().split('\n').at(-1))
  assert.equal(event.kind,'clarify')
  assert.deepEqual(await read(u,'orders'),[])
  assert.equal((await u.send('confirm order')).kind,'ordered')
  assert.equal((await read(u,'orders')).length,1)
})

test('spoken budgets, contextual price changes and repeat orders stay tied to the dish', async t => {
  const lab = await fixture()
  t.after(() => lab.close())
  const u = await lab.user(profile)
  for (const text of ['मुझे कुछ ठीका चाहिए तीन सो के अंदर','मुझे कुछ तीखा चाहिए तीन सौ के अंदर','मुझे कुछ तीखा चाहिए ३०० के अंदर']) {
    const spicy = await u.send(text)
    assert.equal(spicy.kind,'preview',text)
    assert.ok(spicy.cart.total < 300 && dish(spicy.cart).spice_level >= 4,text)
    await u.send('clear cart')
  }
  const unclear = await u.send('त्री हंड्रेड दोसा')
  assert.equal(unclear.kind,'clarify')
  assert.match(unclear.text,/₹300 से कम का डोसा/)
  assert.equal((await read(u,'cart')).total,0)
  const clarified = await u.send('under 300')
  assert.match(dish(clarified.cart).name,/dosa/i)
  assert.ok(clarified.cart.total < 300)
  await u.send('clear cart')
  const initial = await u.send('dosa')
  assert.equal(initial.cart.total,343)
  const refine = await u.send('under 300')
  assert.equal(refine.kind,'clarify')
  assert.match(refine.text,/dosa/i)
  assert.equal((await read(u,'cart')).total,343)
  const lower = await u.send('swap')
  assert.equal(lower.kind,'preview')
  assert.match(dish(lower.cart).name,/dosa/i)
  assert.ok(lower.cart.total < 300)
  const order = await u.send('yes')
  assert.equal(order.kind,'ordered')
  for (const phrase of ['Order this again','Order the previous order again.']) {
    const repeat = await u.send(phrase)
    assert.equal(repeat.kind,'preview')
    assert.deepEqual(repeat.cart.items,order.order.items)
    assert.equal((await read(u,'orders')).length,1)
    await u.send('clear cart')
  }
  const other = await lab.user(profile)
  assert.equal((await other.send('Order this again')).kind,'clarify')
  await other.send('dosa')
  await other.send('make it two')
  await other.send('under 300')
  assert.equal((await other.send('swap')).kind,'refuse')
  assert.equal((await read(other,'cart')).total,686)
  assert.equal((await other.send('yes')).kind,'clarify')
})
