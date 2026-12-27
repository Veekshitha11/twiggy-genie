import { Router } from 'express'
import { groups } from './groups.js'
import { randomBytes, createHash } from 'node:crypto'
import { z } from 'zod'
import { requireUser } from './auth.js'
import { distanceKm } from './restaurants.js'
import {
  conflict,
  restrictions,
  trustedDish,
  trustedVenue,
  needsSecondCheck,
} from './guardrails.js'

const digest = (value) => createHash('sha256').update(value).digest('hex')
const dishId = z.string().regex(/^D\d{4}$/)
const quantity = z.number().int().min(0).max(99)
const add = z
  .object({
    dish_id: dishId,
    quantity: quantity.min(1).default(1),
    replace_dish_id: dishId.optional(),
  })
  .strict()
const place = z
  .object({ confirmation_id: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict()
const noArgs = z.object({}).strict()
const actions = new Map([
  ['add', add],
  ['merge', z.object({picks:z.record(dishId,quantity.min(1)),restaurant:z.string()})],
  ['set', z.object({ dish_id: dishId, quantity }).strict()],
  ['view', noArgs],
  ['clear', noArgs],
  ['preview', noArgs],
  ['place', place],
])
const stages = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
]

export class Problem extends Error {
  constructor(message, status = 409) {
    super(message)
    this.status = status
  }
}

export function statusAt(order, now = Date.now()) {
  if (order.cancelled_at) return 'CANCELLED'
  const seconds = Math.max(
    0,
    (now - new Date(order.placed_at).getTime()) / 1000,
  )
  return stages[Math.min(4, Math.floor(seconds / 30))]
}

function receipt(row) {
  return {
    order_id: row.id,
    placed_at: row.placed_at,
    status: statusAt(row),
    ...row.receipt,
  }
}

async function transaction(pool, fn) {
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    const result = await fn(db)
    await db.query('COMMIT')
    return result
  } catch (err) {
    await db.query('ROLLBACK')
    throw err
  } finally {
    db.release()
  }
}

async function quote(db, profile, items) {
  const ids = Object.keys(items).sort()
  if (!ids.length) return { items: [], total: 0 }
  const { rows } = await db.query(
    `SELECT d.id,d.name,d.price,d.restaurant_id,d.veg_type,d.allergens,d.jain_friendly,d.prep_minutes,
    r.name AS restaurant,r.is_open,r.city,r.cuisine,r.lat,r.lng
    FROM twiggy.dishes d JOIN twiggy.restaurants r ON r.id=d.restaurant_id
    WHERE d.id=ANY($1::text[]) ORDER BY d.id FOR SHARE OF d,r`,
    [ids],
  )
  const first = rows[0]
  if (rows.length !== ids.length) throw new Problem('Unknown dish.', 404)
  if (rows.some((r) => r.restaurant_id !== first.restaurant_id))
    throw new Problem('Finish or clear your cart before changing restaurants.')
  const venueOK = trustedVenue({
    id: first.restaurant_id,
    name: first.restaurant,
    city: first.city,
    cuisine: first.cuisine,
  })
  const avoid = restrictions(profile.allergens)
  const lines = rows.map((d) => ({
    dish_id: d.id,
    name: trustedDish(d) ? d.name : 'Unavailable dish',
    allergens: trustedDish(d) ? d.allergens : null,
    price: d.price,
    quantity: items[d.id],
  }))
  const total = lines.reduce((n, d) => n + d.price * d.quantity, 0)
  const cart = {
    restaurant_id: first.restaurant_id,
    restaurant: venueOK ? first.restaurant : 'Unavailable restaurant',
    items: lines,
    total,
    city: profile.city,
    address: profile.address,
  }
  if (!venueOK || !rows.every(trustedDish))
    return {
      ...cart,
      blocked: 'Catalog details changed. Remove unavailable items.',
    }
  for (const d of rows) {
    const blocked = conflict(d, profile.diet, avoid)
    if (blocked) return { ...cart, blocked }
  }
  if (!first.is_open) return { ...cart, blocked: 'This restaurant is closed.' }
  if (first.city !== profile.city)
    return {
      ...cart,
      blocked: 'This restaurant is outside your delivery city.',
    }
  if (total > profile.budget)
    return {
      ...cart,
      blocked: 'Total exceeds your ₹' + profile.budget + ' budget.',
    }
  const destination =
    profile.delivery ??
    (
      await db.query(
        'SELECT avg(lat) AS lat,avg(lng) AS lng FROM twiggy.restaurants WHERE city=$1',
        [profile.city],
      )
    ).rows[0]
  const travel = Math.ceil((distanceKm(first, destination) * 60) / 20)
  return {
    ...cart,
    eta_minutes: Math.max(...rows.map((d) => d.prep_minutes)) + travel,
    eta_basis: profile.delivery ? 'delivery_pin' : 'city_estimate',
  }
}

async function saveCart(db, user, items) {
  await db.query(
    `UPDATE twiggy.carts SET items=$2,confirmation_hash=NULL,snapshot_hash=NULL,
    expires_at=NULL,second_check=false WHERE user_id=$1`,
    [user, JSON.stringify(items)],
  )
}

async function issue(db, user, cart, hash, second = false) {
  const token = randomBytes(32).toString('hex')
  const {
    rows: [row],
  } = await db.query(
    `UPDATE twiggy.carts SET confirmation_hash=$2,snapshot_hash=$3,
    expires_at=clock_timestamp()+interval '5 minutes',second_check=$4
    WHERE user_id=$1 RETURNING expires_at`,
    [user, digest(token), hash, second],
  )
  return {
    ...cart,
    confirmation_id: token,
    expires_at: row.expires_at,
    requires_second_confirmation: needsSecondCheck(cart.total),
    second_check: second,
  }
}

export async function checkout(pool, user, action, input = {}) {
  const schema = actions.get(action)
  if (!schema) throw new Problem('Unknown cart action.', 400)
  input = schema.parse(input)
  return transaction(pool, async (db) => {
    // Serialize changes and placement for this user, including concurrent profile edits.
    const {
      rows: [profile],
    } = await db.query(
      'SELECT *,xmin::text AS profile_version FROM twiggy.profiles WHERE user_id=$1 FOR UPDATE',
      [user],
    )
    await db.query(
      'INSERT INTO twiggy.carts(user_id) VALUES($1) ON CONFLICT DO NOTHING',
      [user],
    )
    const {
      rows: [state],
    } = await db.query(
      'SELECT * FROM twiggy.carts WHERE user_id=$1 FOR UPDATE',
      [user],
    )
    const items = action === 'clear' ? {} : state.items
    if (action === 'add' && input.replace_dish_id) {
      if (!items[input.replace_dish_id])
        throw new Problem('That dish is no longer in the cart.')
      delete items[input.replace_dish_id]
    }
    const previous = items[input.dish_id] ?? 0
    if (action === 'add' || action === 'set') {
      const count =
        action === 'add' ? previous + input.quantity : input.quantity
      if (count > 99) throw new Problem('Maximum quantity is 99.')
      if (count) items[input.dish_id] = count
      else delete items[input.dish_id]
    }
    if(action==='merge'){
      if(!Object.keys(items).length) throw new Problem('The host cart is empty.')
      for(const [id,n] of Object.entries(input.picks)){
        items[id]=(items[id]||0)+n
        if(items[id]>99) throw new Problem('Maximum quantity is 99.')
      }
    }
    const cart = await quote(db, profile, items)
    if(action==='merge' && cart.restaurant_id!==input.restaurant) throw new Problem('Restaurant changed.')
    if (action === 'view') return cart
    if (['add', 'set', 'clear', 'merge'].includes(action)) {
      const reducing = action === 'set' && input.quantity < previous
      if (cart.blocked && !reducing) throw new Problem(cart.blocked)
      await saveCart(db, user, items)
      return cart
    }
    if (!cart.items.length || cart.blocked)
      throw new Problem(cart.blocked || 'Cart is empty.')
    const hash = digest(JSON.stringify([profile, cart]))
    if (action === 'preview') return issue(db, user, cart, hash)
    if (
      action !== 'place' ||
      !input.confirmation_id ||
      state.confirmation_hash !== digest(input.confirmation_id) ||
      state.snapshot_hash !== hash
    )
      throw new Problem('Preview the current cart again.')
    const {
      rows: [valid],
    } = await db.query(
      'SELECT user_id FROM twiggy.carts WHERE user_id=$1 AND expires_at>clock_timestamp()',
      [user],
    )
    if (!valid)
      throw new Problem('Confirmation expired. Preview your cart again.')
    if (needsSecondCheck(cart.total) && !state.second_check)
      return issue(db, user, cart, hash, true)
    const {
      rows: [order],
    } = await db.query(
      'INSERT INTO twiggy.orders(user_id,receipt) VALUES($1,$2) RETURNING *',
      [user, JSON.stringify(cart)],
    )
    await saveCart(db, user, {})
    return receipt(order)
  })
}

export async function trackOrder(pool, user, id) {
  const {
    rows: [row],
  } = await pool.query(
    'SELECT * FROM twiggy.orders WHERE user_id=$1 AND id=$2',
    [user, z.string().uuid().parse(id)],
  )
  if (!row) throw new Problem('Order not found.', 404)
  return receipt(row)
}
export async function cancelOrder(pool, user, id) {
  const {
    rows: [row],
  } = await pool.query(
    `UPDATE twiggy.orders SET cancelled_at=clock_timestamp()
      WHERE user_id=$1 AND id=$2 AND cancelled_at IS NULL
      AND placed_at>clock_timestamp()-interval '60 seconds' RETURNING *`,
    [user, z.string().uuid().parse(id)],
  )
  if (!row)
    throw new Problem('Order unavailable or cancellation window closed.')
  return receipt(row)
}

export function orders(pool) {
  const router = Router()
  const auth = requireUser(pool)
  function run(action, parse = (req) => req.body ?? {}) {
    return async (req, res) =>
      res.json(await checkout(pool, req.userId, action, parse(req)))
  }
  groups(router,pool,auth,checkout)
  router.get('/cart', auth, run('view'))
  router.post('/cart/items', auth, run('add'))
  router.put(
    '/cart/items/:id',
    auth,
    run('set', (req) => ({
      ...z.object({ quantity }).strict().parse(req.body),
      dish_id: req.params.id,
    })),
  )
  router.delete('/cart', auth, run('clear'))
  router.post('/orders/preview', auth, run('preview'))
  router.post('/orders', auth, run('place'))
  router.get('/orders', auth, async (req, res) => {
    const { rows } = await pool.query(
      'SELECT * FROM twiggy.orders WHERE user_id=$1 ORDER BY placed_at DESC LIMIT 20',
      [req.userId],
    )
    res.json(rows.map(receipt))
  })
  router.get('/orders/:id', auth, async (req, res) =>
    res.json(await trackOrder(pool, req.userId, req.params.id)),
  )
  router.post('/orders/:id/cancel', auth, async (req, res) =>
    res.json(await cancelOrder(pool, req.userId, req.params.id)),
  )
  router.use((err, req, res, next) => {
    if (err instanceof z.ZodError)
      return res
        .status(400)
        .json({ error: 'Invalid dish, quantity or confirmation ID.' })
    if (err instanceof Problem)
      return res.status(err.status).json({ error: err.message })
    console.error('Order request failed', err.code)
    res
      .status(503)
      .json({ error: 'Ordering unavailable. Check orders before retrying.' })
  })
  return router
}
