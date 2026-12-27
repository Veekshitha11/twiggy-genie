import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from '../scripts/fixture.js'
import { conditions, weatherClient } from '../server/weather.js'

const profile = { city: 'Bengaluru', diet: 'veg', budget: 1000, allergens: ['peanut'] }

test('conditions classify rain, heat, cold and mild weather', () => {
  assert.equal(conditions(), null)
  assert.equal(conditions({ temperature_2m: 24, precipitation: -1 }), null)
  assert.equal(conditions({ temperature_2m: 'hot', precipitation: 0 }), null)
  const rainy = conditions({ temperature_2m: 24, precipitation: 0.4 })
  assert.equal(rainy.temp, '24°C')
  assert.equal(rainy.en, 'rainy')
  assert.match('Medu Vada', rainy.match)
  assert.equal(conditions({ temperature_2m: 33, precipitation: 0 }).en, 'hot')
  assert.equal(conditions({ temperature_2m: 12, precipitation: 0 }).en, 'cool')
  assert.equal(conditions({ temperature_2m: 24, precipitation: 0 }).match, null)
})

test('weatherClient uses fixed city coordinates, caches and survives failures', async () => {
  let calls = 0
  const client = weatherClient(async (url, options) => {
    calls++
    assert.ok(options.signal instanceof AbortSignal)
    const parsed = new URL(url)
    assert.equal(parsed.origin + parsed.pathname, 'https://api.open-meteo.com/v1/forecast')
    assert.deepEqual([...parsed.searchParams.keys()].sort(), ['current', 'latitude', 'longitude'])
    assert.equal(parsed.searchParams.get('latitude'), '12.97')
    assert.equal(parsed.searchParams.get('longitude'), '77.59')
    return Response.json({ current: { temperature_2m: 31.4, precipitation: 0 } })
  })
  const result = await client('Bengaluru')
  assert.equal(result.en, 'hot')
  assert.equal(result.temp, '31°C')
  assert.equal(await client('Bengaluru'), result)
  assert.equal(calls, 1)
  assert.equal(await client('Nowhere'), null)
  assert.equal(calls, 1)

  let failed = 0
  const offline = weatherClient(async () => {
    failed++
    throw new Error('offline')
  })
  assert.equal(await offline('Delhi'), null)
  assert.equal(await offline('Delhi'), null)
  assert.equal(failed, 1)
})

test('weather suggestions adapt to conditions, localize and degrade gracefully', async t => {
  const lab = await fixture({
    weather: async () => ({ temp: '24°C', en: 'rainy', hi: 'बारिश', match: /vada|pav bhaji|noodles|sambar|khichdi|paratha/i }),
  })
  t.after(() => lab.close())
  const u = await lab.user(profile)
  const rainy = await u.send('weather suggestions')
  assert.equal(rainy.kind, 'info')
  assert.match(rainy.text, /Bengaluru is rainy \(24°C\)/)
  assert.match(rainy.text, /vada|pav bhaji|noodles|sambar|khichdi|paratha/i)
  assert.equal(rainy.weatherSource, 'Open-Meteo')
  assert.equal((await (await u.request('cart')).json()).total, 0)

  const hindi = await u.send('मौसम के हिसाब से क्या खाऊँ')
  assert.equal(hindi.lang, 'hi')
  assert.match(hindi.text, /बारिश/)
  assert.equal(hindi.weatherSource, 'Open-Meteo')

  const unavailable = await fixture({ weather: weatherClient(async () => {
    throw new Error('offline')
  }) })
  t.after(() => unavailable.close())
  const guest = await unavailable.user(profile)
  const fallback = await guest.send('weather suggestions')
  assert.equal(fallback.kind, 'info')
  assert.match(fallback.text, /Live weather is unavailable/)
  assert.match(fallback.text, /₹/)
  assert.equal(fallback.weatherSource, undefined)
  assert.doesNotMatch((await guest.send('suggest something')).text, /Live weather is unavailable/)
})
