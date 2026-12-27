import {
  allergenConflict,
  compatible,
  restrictions,
  trustedDish,
  trustedVenue,
} from './guardrails.js'
export { compatible } from './guardrails.js'
import { Router } from 'express'
import { z } from 'zod'
import { requireUser } from './auth.js'

const number = (max) =>
  z
    .string()
    .regex(/^\d+(\.\d+)?$/)
    .transform(Number)
    .pipe(z.number().max(max))
    .optional()
const filters = z
  .object({
    show_diet_info: z.literal('true').optional(),
    q: z.string().trim().max(100).default(''),
    cuisine: z.string().trim().max(60).default(''),
    veg: z.enum(['true', 'false']).optional(),
    max_price: number(1000000),
    min_rating: number(5),
    max_eta: number(10000),
    min_spice: number(5),
    max_spice: number(5),
  })
  .strict()

export function distanceKm(a, b) {
  const rad = Math.PI / 180
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) *
      Math.cos(b.lat * rad) *
      Math.sin(((b.lng - a.lng) * rad) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)))
}

export async function browse(db, userId, filters, id, previewCity) {
  const {
    rows: [p],
  } = await db.query(
    'SELECT city,diet,allergens,budget,delivery FROM twiggy.profiles WHERE user_id=$1',
    [userId],
  )
  if (previewCity && previewCity !== p.city) {
    p.city = previewCity
    p.delivery = null
  }
  const { rows } = await db.query(
    `
    SELECT r.id,r.name,r.city,r.cuisine,r.lat,r.lng,r.rating::float8 AS rating,
      r.is_open,r.open_hours,r.price_band,
      (SELECT json_agg(json_build_object(
        'id',d.id,'restaurant_id',d.restaurant_id,'name',d.name,'veg_type',d.veg_type,
        'jain_friendly',d.jain_friendly,'spice_level',d.spice_level,'allergens',d.allergens,
        'price',d.price,'prep_minutes',d.prep_minutes,'rating',d.rating
      ) ORDER BY d.id) FROM twiggy.dishes d WHERE d.restaurant_id=r.id) AS items
    FROM twiggy.restaurants r WHERE r.city=$1 ORDER BY r.rating DESC,r.id`,
    [p.city],
  )
  const destination = p.delivery ?? {
    lat: rows.reduce((n, r) => n + r.lat, 0) / rows.length,
    lng: rows.reduce((n, r) => n + r.lng, 0) / rows.length,
  }
  const avoid = restrictions(p.allergens)
  const price = Math.min(p.budget, filters.max_price ?? Infinity)
  const meta = {
    city: p.city,
    eta_basis: p.delivery ? 'delivery_pin' : 'city_estimate',
    max_price: price,
  }
  if (!avoid)
    meta.warning =
      'Cannot check all profile allergens against the catalog. No dishes shown.'
  // Only the web search opts in. Keep informational matches out of orderable results.
  const showInfo = !id && filters.show_diet_info === 'true' && filters.q.trim() &&
    filters.veg !== 'true' && p.diet !== 'nonveg'
  const outsideDiet = []
  const result = []
  for (const { items, ...r } of rows) {
    if (!trustedVenue(r)) continue
    if (id ? r.id !== id : !r.is_open) continue
    const km = distanceKm(r, destination)
    const travel = Math.ceil((km * 60) / 20)
    const query = filters.q.toLowerCase()
    const restaurantMatches = (r.name + ' ' + r.cuisine)
      .toLowerCase()
      .includes(query)
    const matches = (items ?? [])
      .filter(
        (d) =>
          trustedDish(d) &&
          !allergenConflict(d, avoid) &&
          (filters.veg !== 'true' || d.veg_type === 'veg') &&
          r.cuisine.toLowerCase().includes(filters.cuisine.toLowerCase()) &&
          r.rating >= (filters.min_rating ?? 0) &&
          d.price <= price &&
          d.prep_minutes + travel <= (filters.max_eta ?? Infinity) &&
          d.spice_level >= (filters.min_spice ?? 0) &&
          d.spice_level <= (filters.max_spice ?? 5) &&
          (restaurantMatches || d.name.toLowerCase().includes(query)),
      )
      .map((d) => ({ ...d, eta_minutes: d.prep_minutes + travel }))
    const dishes = matches.filter(d => compatible(d, p.diet, avoid))
    if (showInfo) {
      const summary = new Map()
      for (const d of matches) {
        if (!d.name.toLowerCase().includes(query) || dishes.includes(d)) continue
        const name = d.name.replace(/ \((Regular|Large|Combo|Special)\)$/i, '')
        const key = JSON.stringify([name, d.veg_type, d.allergens.includes('egg')])
        const previous = summary.get(key)
        if (!previous || previous.min_price > d.price) {
          summary.set(key, {
            name, restaurant: r.name, min_price: d.price,
            category: d.veg_type === 'nonveg' ? 'Non-vegetarian'
              : d.veg_type === 'egg' || d.allergens.includes('egg') ? 'Contains egg'
              : 'Not marked Jain-friendly',
          })
        }
      }
      outsideDiet.push(...summary.values())
    }
    const info = {
      ...r,
      distance_km: Number(km.toFixed(2)),
      travel_minutes: travel,
    }
    if (id) return { ...meta, restaurant: info, dishes }
    if (dishes.length)
      result.push({
        ...info,
        matching_dishes: dishes.length,
        min_price: Math.min(...dishes.map((d) => d.price)),
        fastest_eta: Math.min(...dishes.map((d) => d.eta_minutes)),
      })
  }
  if (showInfo && outsideDiet.length) meta.outside_diet = outsideDiet
  return id ? null : { ...meta, restaurants: result }
}

export function restaurants(db) {
  const router = Router()
  router.get(
    ['/', '/:id/menu', '/explore/:city', '/explore/:city/:id/menu'],
    requireUser(db),
    async (req, res) => {
      if (
        req.params.city &&
        ![
          'Delhi',
          'Mumbai',
          'Bengaluru',
          'Hyderabad',
          'Chennai',
          'Pune',
        ].includes(req.params.city)
      )
        return res.status(404).json({ error: 'City unavailable.' })
      const parsed = filters.safeParse(req.query)
      if (!parsed.success || parsed.data.min_spice > parsed.data.max_spice)
        return res.status(400).json({ error: 'Invalid catalog filters.' })
      const result = await browse(
        db,
        req.userId,
        parsed.data,
        req.params.id,
        req.params.city,
      )
      if (!result)
        return res
          .status(404)
          .json({ error: 'Restaurant unavailable in your city.' })
      res.json(result)
    },
  )
  router.use((err, req, res, next) => {
    console.error('Catalog request failed', err.code)
    res.status(503).json({ error: 'Catalog unavailable.' })
  })
  return router
}
