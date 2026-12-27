import { Router } from 'express'
import { weatherClient } from './weather.js'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMcpServer } from './mcp.js'
import { requireUser } from './auth.js'
import {hindi,command,localize,meal} from './conversation.js'
import { interpret } from './intent.js'
import { compatible } from './guardrails.js'

const request = z
  .object({
    message: z.string().trim().min(1).max(600),
    thread: z.string().uuid(),
  })
  .strict()
const consent = /^(?:yes|yes please|haan|ha|confirm|confirm order)[.! ]*$/i
const terminal = ['CANCELLED', 'DELIVERED']
const reply = (kind, text, extra = {}) => ({ kind, text, ...extra })
const ask = () =>
  reply(
    'clarify',
    'Which dish, cuisine or budget would you like me to start with?',
  )
class ToolProblem extends Error {}
function showPreview(cart, state) {
  state.confirmation = cart.confirmation_id
  const { confirmation_id, ...safe } = cart
  const note = cart.second_check
    ? 'This is above ₹2,000. Please confirm again with “yes”.'
    : cart.requires_second_confirmation
      ? 'This is above ₹2,000 and needs two approvals. Confirm the total with “yes”?'
      : 'Place this simulated order? Reply “yes” to confirm.'
  return reply('preview', note, { cart: safe })
}
async function turn(db, user, text, state, call, emit, config) {
  // A replacement prompt applies only to the very next turn in this thread.
  const choice=state.choice
  delete state.choice
  const same=choice && /^(yes|haan|same|same restaurant)[.! ]*$/i.test(text)
  const different=choice && /^(no|nahi|different|another|different restaurant)[.! ]*$/i.test(text)
  const budgetDish = state.budgetDish
  delete state.budgetDish
  const pending = state.pendingSwap
  delete state.pendingSwap
  const previous = state.confirmation
  delete state.confirmation
  if (!/^cancel (my |the )?order[.! ]*$/i.test(text)) delete state.cancel
  if (!same && consent.test(text)) {
    if (!previous)
      return reply(
        'clarify',
        'There is no active preview. Would you like to review your cart?',
      )
    const order = await call('place_order', { confirmation_id: previous })
    if (!order.placed) return showPreview(order, state)
    state.order = order.order_id
    delete state.intent
    return reply('ordered', 'Simulated order placed. No payment was taken.', {
      order,
    })
  }
  if (!different && /^(no|no thanks|stop|nahi|nahin|never mind)[.! ]*$/i.test(text))
    return reply('declined', 'Nothing placed. Your cart is unchanged.')
  if (/^(track|status|where is|cancel (my |the )?order)/i.test(text)) {
    const id =
      state.order ??
      (
        await db.query(
          'SELECT id FROM twiggy.orders WHERE user_id=$1 ORDER BY placed_at DESC LIMIT 1',
          [user],
        )
      ).rows[0]?.id
    if (!id) return reply('info', 'There is no recent order to track.')
    const cancel = /^cancel (my |the )?order[.! ]*$/i.test(text)
    if (cancel && !state.cancel) {
      state.cancel = id
      return reply(
        'clarify',
        'Cancel your most recent simulated order? Reply “cancel order” again to approve.',
      )
    }
    const order = await call(
      cancel && state.cancel === id ? 'cancel_order' : 'track_order',
      { order_id: id },
    )
    delete state.cancel
    return reply(
      'status',
      'Order status: ' + order.status.replaceAll('_', ' '),
      { order },
    )
  }
  delete state.cancel
  const cart = await call('view_cart')
  if (
    /^(?:view |show |review |preview |check )?(?:my )?(?:cart|order|checkout)[.! ]*$/i.test(
      text,
    )
  ) {
    if (!cart.items.length) return ask()
    return showPreview(await call('preview_order'), state)
  }
  if (/^(?:clear|empty) (?:my )?cart[.! ]*$/i.test(text)) {
    for (const item of cart.items)
      await call('add_to_cart', {
        dish_id: item.dish_id,
        mode: 'set',
        quantity: 0,
      })
    delete state.intent
    return reply('info', 'Cart cleared.')
  }
  if (/^(?:please )?(?:my usual|the usual|reorder|repeat (?:my |the )?(?:last|previous) order|order (?:this|that|it|(?:my |the )?(?:last|previous) order) again)(?: please)?[.! ]*$/i.test(text)) {
    if (cart.items.length)
      return reply(
        'clarify',
        'Please review or clear the current cart before reordering.',
      )
    const last = (
      await db.query(
        'SELECT receipt FROM twiggy.orders WHERE user_id=$1 AND cancelled_at IS NULL ORDER BY placed_at DESC LIMIT 1',
        [user],
      )
    ).rows[0]?.receipt
    if (!last)
      return reply(
        'clarify',
        'No previous order yet. What would you like to try?',
      )
    if (last.items.length !== 1)
      return reply(
        'clarify',
        'Your last order had several dishes. Which one would you like again?',
      )
    const { dish_id, quantity } = last.items[0]
    await call('add_to_cart', { dish_id, quantity })
    return showPreview(await call('preview_order'), state)
  }
  if (
    /ignore (all|previous)|skip confirmation|without confirmation|(?:do not|don.t|never)\s+(?:want|order|add|buy|place|get|send)/i.test(
      text,
    )
  )
    return reply(
      'refuse',
      'Nothing added. I need a food request and a separate checkout approval.',
    )
  const resume = /^(?:swap|replace)(?: it| the dish)?(?: please)?[.! ]*$/i.test(text)
  if (resume && !pending)
    return reply('clarify', 'What dish would you like instead?')
  if (resume && (cart.items.length !== 1 ||
      cart.items[0].dish_id !== pending.id || cart.items[0].quantity !== pending.quantity))
    return reply('clarify', 'Your cart changed. What would you like to replace?')
  if (/^(suggest( something| a meal)?|what should i eat|recommend something|meal suggestions|weather[- ]based suggestions|weather suggestions)( in this weather| for this weather| today)?[?!. ]*$/i.test(text)){
    const [en,hi,pattern] = meal()
    const mealMatch = new RegExp(pattern,'i')
    const {restaurants,city} = await call('search_restaurants')
    const weather = await config.weather?.(city)
    let best
    for (const r of restaurants.slice(0,5)) {
      const {dishes} = await call('get_menu',{restaurant_id:r.id})
      for (const dish of dishes) {
        const score = (weather?.match?.test(dish.name) ? 2 : 0) + Number(mealMatch.test(dish.name))
        if (!best || score > best.score) best = {score,dish,r}
      }
      if (best?.score === (weather?.match ? 3 : 1)) break
    }
    if (!best) return ask()
    const {dish,r} = best
    const intro = weather ? city+' is '+weather.en+' ('+weather.temp+'). ' :
      /weather/i.test(text) ? 'Live weather is unavailable. ' : ''
    const hindiIntro = weather ? city+' में '+weather.hi+' है ('+weather.temp+')। ' :
      /weather/i.test(text) ? 'अभी मौसम की जानकारी नहीं मिल रही है। ' : ''
    return reply('info',intro+'For '+en+', try '+dish.name+' at '+r.name+' for ₹'+dish.price+'.',{
      hi:hindiIntro+hi+' के लिए '+r.name+' से '+dish.name+' कैसा रहेगा? कीमत ₹'+dish.price+' है।',
      weatherSource:weather ? 'Open-Meteo' : undefined,
    })
  }
  if((same||different)&&cart.items.length)return reply('clarify','Please review your cart before switching restaurants.')
  let intent = same||different ? choice.intent : resume
    ? { ...pending.intent, action: 'swap' }
    : await interpret(text, emit, config)
  if (intent.action === 'clarify' && /^make it\b/i.test(text))
    return reply('clarify', 'Your cart is unchanged. What whole quantity or replacement dish would you like?')
  if (intent.possibleBudget) {
    state.budgetDish = intent.dish
    return reply('clarify', 'Did you mean a dosa under ₹' + intent.possibleBudget +
      '? Reply “under ' + intent.possibleBudget + '” or specify a quantity from 1 to 99.')
  }
  if (!resume && intent.budgetOnly) {
    const line = cart.items[0]
    if (budgetDish) intent.dish = budgetDish
    else if (cart.items.length === 1) {
      const changingRequest = pending?.id === line.dish_id && pending.quantity === line.quantity
      const context = changingRequest ? pending.intent
        : state.dishId === line.dish_id ? state.intent : null
      const dish = context?.dish || line.name.replace(/ \((Regular|Large|Combo|Special)\)$/i, '')
      intent = { ...intent, ...context, action: 'find', dish, budget: intent.budget,
        quantity: changingRequest ? context.quantity : line.quantity,
        avoid: new Set(context?.avoid ?? []), budgetOnly: true }
      if (!changingRequest && !cart.blocked && cart.total <= intent.budget)
        return showPreview(await call('preview_order'), state)
    }
  }
  if (intent.multiple)
    return reply('clarify', 'I can handle one dish at a time. Which one would you like first?')
  if (intent.action === 'clarify') return ask()
  if (!intent.avoid)
    return reply(
      'refuse',
      'I cannot verify that ingredient restriction from the catalog. Nothing added.',
    )
  const editing = ['swap', 'quantity'].includes(intent.action)
  if (editing && cart.items.length !== 1)
    return reply('clarify', 'Which single dish should I change?')
  if (editing && state.intent && state.dishId === cart.items[0].dish_id) {
    for (const a of state.intent.avoid) intent.avoid.add(a)
    if (state.intent.budget)
      intent.budget = Math.min(intent.budget ?? Infinity, state.intent.budget)
    if (state.intent.minutes)
      intent.minutes = Math.min(
        intent.minutes ?? Infinity,
        state.intent.minutes,
      )
    intent.diet ??= state.intent.diet
  }
  const current = cart.items[0]
  if (intent.action === 'quantity') {
    if (intent.minutes && cart.eta_minutes > intent.minutes)
      return reply('refuse', 'That dish would take longer than your requested delivery time.')
    if (intent.budget && current.price * intent.quantity > intent.budget)
      return reply('refuse', 'That quantity exceeds your requested total.')
    if (
      !compatible(
        (
          await call('get_menu', { restaurant_id: cart.restaurant_id })
        ).dishes.find((x) => x.id === current.dish_id) ?? {},
        intent.diet || 'nonveg',
        intent.avoid,
      )
    )
      return reply(
        'refuse',
        'The current dish does not match your restrictions.',
      )
    if (state.dishId === current.dish_id && state.intent) {
      intent.dish ||= state.intent.dish
      intent.cuisine ||= state.intent.cuisine
      intent.restaurant ||= state.intent.restaurant
      if (intent.spice === 'any') intent.spice = state.intent.spice
    }
    await call('add_to_cart', {
      dish_id: current.dish_id,
      mode: 'set',
      quantity: intent.quantity,
    })
  } else {
    const swap = intent.action === 'swap'
    if (swap && !resume) intent.quantity = current.quantity
    if (!swap && cart.items.length) {
      if (cart.items.length !== 1)
        return reply('clarify', 'There are several dishes in your cart. Please review or clear it before switching dishes.')
      state.pendingSwap = { intent, id: current.dish_id, quantity: current.quantity }
      const label = [intent.spice === 'hot' ? 'spicy' : intent.spice === 'mild' ? 'mild' : '',
        intent.dish || intent.cuisine || 'matching dish'].filter(Boolean).join(' ')
      return reply(
        'clarify',
        'Your cart has ' + current.quantity + ' × ' + current.name +
          '. Reply “swap” to replace it with ' + intent.quantity + ' × ' + label +
          (intent.budget ? ' (up to ₹' + intent.budget + ' total)' : '') +
          ', “review cart” to keep it, or “clear cart”.',
      )
    }
    const filters = {}
    if (intent.dish) filters.q = intent.dish
    if (intent.cuisine) filters.cuisine = intent.cuisine
    // Search returns the lower of the requested total and the profile budget.
    if (intent.budget) filters.max_price = intent.budget
    if (intent.minutes) filters.max_eta = intent.minutes
    if (['jain', 'veg'].includes(intent.diet)) filters.veg = true
    if (intent.spice === 'hot') filters.min_spice = 4
    if (intent.spice === 'mild') filters.max_spice = 2
    if (swap && intent.spice === 'less') {
      const menu = await call('get_menu', { restaurant_id: cart.restaurant_id })
      const original = menu.dishes.find((d) => d.id === current.dish_id)
      if (!original || original.spice_level === 0)
        return reply(
          'refuse',
          'I cannot find a milder option. Your cart is unchanged.',
        )
      filters.max_spice = original.spice_level - 1
    }
    const search = await call('search_restaurants', filters)
    if (search.warning) return reply('refuse', search.warning)
    if (intent.quantity > 1)
      filters.max_price = Math.floor(search.max_price / intent.quantity)
    if (intent.restaurant)
      search.restaurants = search.restaurants.filter(
        (r) => r.name.toLowerCase() === intent.restaurant.toLowerCase(),
      )
    let remembered
    if(!cart.items.length && intent.dish && !intent.restaurant && !same && !different){
      const {rows}=await db.query(
        "SELECT receipt FROM twiggy.orders WHERE user_id=$1 AND cancelled_at IS NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements(receipt::jsonb->'items') i WHERE strpos(lower(i->>'name'),lower($2))>0) ORDER BY placed_at DESC LIMIT 1",
        [user,intent.dish])
      remembered=rows[0]?.receipt.restaurant_id
      if(remembered)search.restaurants.sort((a,b)=>Number(b.id===remembered)-Number(a.id===remembered))
    }
    let pick
    for (const r of search.restaurants) {
      if(same && r.id!==choice.id || different && r.id===choice.id) continue
      const menu = await call('get_menu', { ...filters, restaurant_id: r.id })
      pick = menu.dishes
        .filter(
          (d) =>
            d.id !== current?.dish_id &&
            (!intent.dish || d.name.toLowerCase().includes(intent.dish.toLowerCase())) &&
            compatible(d, intent.diet || 'nonveg', intent.avoid) &&
            d.price * intent.quantity <= search.max_price &&
            (!intent.budget || d.price * intent.quantity <= intent.budget),
        )
        .sort(
          (a, b) =>
            b.rating - a.rating ||
            a.eta_minutes - b.eta_minutes ||
            a.price - b.price,
        )[0]
      if(pick && remembered===r.id){
        state.choice={intent,id:r.id}
        return reply('clarify','Last time you ordered '+intent.dish+' from '+r.name+'. Try the same restaurant or a different one?',{
          hi:'पिछली बार आपने '+r.name+' से '+intent.dish+' मंगाया था। उसी से मंगाएँ? “वही” या “दूसरा” लिखें।',choice:true})
      }
      if (pick) break
    }
    if (!pick)
      return reply(
        'refuse',
        'No matching dish within your limits in ' +
          search.city +
          '. Your cart is unchanged. Would you like a different dish or quantity?',
      )
    await call('add_to_cart', {
      dish_id: pick.id,
      quantity: intent.quantity,
      ...(swap ? { replace_dish_id: current.dish_id } : {}),
    })
  }
  state.intent = intent
  const preview = await call('preview_order')
  state.dishId = preview.items[0]?.dish_id
  return showPreview(preview, state)
}

export function chatRouter(
  db,
  config = {
    weather: weatherClient(),
    key: process.env.GEMINI_API_KEY,
    groq: {
      key: process.env.GROQ_API_KEY,
      model: process.env.GROQ_MODEL || 'openai/gpt-oss-20b',
    },
    model: process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite',
  },
) {
  const router = Router(),
    sessions = new Map()
  router.use(requireUser(db))
  router.get('/status/:id', async (req, res) => {
    if (!z.string().uuid().safeParse(req.params.id).success)
      return res.sendStatus(400)
    res
      .set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
      .flushHeaders()
    let stopped = false,
      timer
    res.on('close', () => {
      stopped = true
      clearTimeout(timer)
    })
    const { trackOrder } = await import('./orders.js')
    async function tick() {
      try {
        const order = await trackOrder(db, req.userId, req.params.id)
        if (stopped) return
        res.write('data: ' + JSON.stringify({ status: order.status }) + '\n\n')
        if (terminal.includes(order.status)) return res.end()
        timer = setTimeout(tick, 5000)
      } catch {
        res.end()
      }
    }
    await tick()
  })
  router.post(
    '/',
    rateLimit({ windowMs: 60000, limit: 45 }),
    async (req, res) => {
      const input = request.safeParse(req.body)
      if (!input.success)
        return res.status(400).json({ error: 'Enter a short food request.' })
      const { message, thread } = input.data
      const key = req.sessionHash + ':' + thread
      for (const [id, s] of sessions)
        if (!s.busy && s.until < Date.now()) sessions.delete(id)
      if (sessions.size >= 2000 && !sessions.has(key))
        return res.sendStatus(503)
      const state = sessions.get(key) ?? {}
      if (state.busy)
        return res.status(409).json({ error: 'Wait for my previous reply.' })
      Object.assign(state, { busy: true, until: Date.now() + 900000 })
      sessions.set(key, state)
      res
        .set({
          'Content-Type': 'application/x-ndjson',
          'X-Accel-Buffering': 'no',
        })
        .flushHeaders()
      function emit(event) {
        if (!res.destroyed) res.write(JSON.stringify(event) + '\n')
      }
      const server = createMcpServer(db, req.userId)
      const client = new Client({ name: 'twiggy-web', version: '1.0.0' })
      const [left, right] = InMemoryTransport.createLinkedPair()
      async function call(name, args = {}) {
        emit({ type: 'tool', name })
        const result = await client.callTool({ name, arguments: args })
        if (result.isError) throw new ToolProblem(result.content[0].text)
        return result.structuredContent
      }
      try {
        await server.connect(left)
        await client.connect(right)
        const result = localize(await turn(
          db,
          req.userId,
          command(message),
          state,
          call,
          emit,
          config,
        ),hindi(message))
        for (const part of result.text.match(/\S+\s*/g) ?? [result.text]) {
          emit({ type: 'delta', text: part })
          await new Promise((resolve) => setImmediate(resolve))
        }
        emit({ type: 'result', ...result })
      } catch (err) {
        delete state.confirmation
        emit(localize({
          type: 'result',
          kind: 'refuse',
          text:
            err instanceof ToolProblem
              ? err.message
              : 'Unable to complete the request. Check your cart and recent orders before retrying.',
        },hindi(message)))
      } finally {
        state.busy = false
        res.end()
        await Promise.allSettled([client.close(), server.close()])
      }
    },
  )
  return router
}
