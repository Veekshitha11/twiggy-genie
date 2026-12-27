import { Router } from 'express'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import { requireUser } from './auth.js'
import { browse } from './restaurants.js'
import { checkout, trackOrder, cancelOrder, Problem } from './orders.js'

const text = z.string()
const integer = z.number().int().nonnegative()
const restaurantId = text.regex(/^R\d{3}$/)
const dishId = text.regex(/^D\d{4}$/)
const confirmation = text.regex(/^[a-f0-9]{64}$/)
const orderId = text.uuid()
const basis = z.enum(['delivery_pin', 'city_estimate'])
const filters = {
  q: text
    .trim()
    .max(100)
    .optional()
    .describe('Dish, restaurant or cuisine search text'),
  cuisine: text.trim().max(60).optional(),
  veg: z.boolean().optional().describe('Further restrict to vegetarian dishes'),
  min_rating: z.number().min(0).max(5).optional(),
  max_price: integer
    .max(1000000)
    .optional()
    .describe('Rupees per dish, capped by the profile budget'),
  max_eta: integer
    .max(10000)
    .optional()
    .describe('Maximum delivery time in minutes'),
  min_spice: integer.max(5).optional(),
  max_spice: integer.max(5).optional(),
}
const restaurant = z.object({
  id: restaurantId,
  name: text,
  city: text,
  cuisine: text,
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  is_open: z.boolean(),
  open_hours: text,
  price_band: integer,
  distance_km: z.number(),
  travel_minutes: integer,
})
const dish = z.object({
  id: dishId,
  restaurant_id: restaurantId,
  name: text,
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: integer,
  allergens: z.array(text),
  price: integer,
  prep_minutes: integer,
  rating: z.number(),
  eta_minutes: integer,
})
const meta = {
  city: text,
  eta_basis: basis,
  max_price: z.number(),
  warning: text.optional(),
}
const cart = {
  items: z.array(
    z.object({
      dish_id: dishId,
      name: text,
      price: integer,
      quantity: integer,
      allergens: z.array(text).nullable().optional(),
    }),
  ),
  total: integer,
  restaurant_id: restaurantId.optional(),
  restaurant: text.optional(),
  city: text.optional(),
  address: text.optional(),
  eta_minutes: integer.optional(),
  eta_basis: basis.optional(),
  blocked: text.optional(),
}
const preview = {
  confirmation_id: confirmation,
  expires_at: text.datetime(),
  requires_second_confirmation: z.boolean(),
  second_check: z.boolean(),
}
const order = {
  order_id: orderId,
  placed_at: text.datetime(),
  status: z.enum([
    'PLACED',
    'ACCEPTED',
    'PREPARING',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'CANCELLED',
  ]),
}

export function createMcpServer(db, user) {
  const server = new McpServer({ name: 'twiggy-genie', version: '1.0.0' })
  function register(
    name,
    description,
    input,
    output,
    handler,
    readOnly = false,
  ) {
    const outputSchema = z.object(output).strict()
    server.registerTool(
      name,
      {
        description,
        inputSchema: z.object(input).strict(),
        outputSchema,
        annotations: {
          readOnlyHint: readOnly,
          destructiveHint: !readOnly,
          openWorldHint: false,
        },
      },
      async (args) => {
        try {
          const value = await handler(args)
          // Convert PostgreSQL timestamps into their wire representation.
          const result = outputSchema.parse(JSON.parse(JSON.stringify(value)))
          return {
            structuredContent: result,
            content: [{ type: 'text', text: JSON.stringify(result) }],
          }
        } catch (err) {
          const message =
            err instanceof Problem
              ? err.message
              : 'Request failed. Check your cart or order status before retrying.'
          if (!(err instanceof Problem))
            console.error('MCP tool failed', name, err.code ?? err.name)
          return { isError: true, content: [{ type: 'text', text: message }] }
        }
      },
    )
  }
  async function find({ restaurant_id, ...args }) {
    if (args.min_spice > args.max_spice)
      throw new Problem('Minimum spice exceeds maximum.')
    const result = await browse(
      db,
      user,
      { q: '', cuisine: '', ...args, veg: String(args.veg === true) },
      restaurant_id,
    )
    if (!result)
      throw new Problem('Restaurant unavailable in your delivery city.')
    return result
  }
  register(
    'search_restaurants',
    'Search open restaurants in the saved city. Diet, allergens and budget always apply.',
    filters,
    {
      ...meta,
      restaurants: z.array(
        restaurant.extend({
          matching_dishes: integer,
          min_price: integer,
          fastest_eta: integer,
        }),
      ),
    },
    find,
    true,
  )
  register(
    'get_menu',
    'List matching dishes by restaurant ID. Check is_open before adding.',
    { restaurant_id: restaurantId, ...filters },
    { ...meta, restaurant, dishes: z.array(dish) },
    find,
    true,
  )
  register(
    'add_to_cart',
    'Add a dish. Use mode set for an absolute quantity, including zero to remove. Cart edits invalidate previews.',
    {
      dish_id: dishId,
      quantity: integer.max(99).default(1),
      mode: z.enum(['add', 'set']).default('add'),
      replace_dish_id: dishId
        .optional()
        .describe('In add mode replace a cart line atomically.'),
    },
    cart,
    ({ mode, quantity, dish_id, replace_dish_id }) => {
      if (!quantity && mode === 'add')
        throw new Problem('Use set mode to remove a dish.')
      return checkout(db, user, mode, {
        quantity,
        dish_id,
        ...(replace_dish_id ? { replace_dish_id } : {}),
      })
    },
  )
  register(
    'view_cart',
    'Read the signed-in user’s current cart.',
    {},
    cart,
    () => checkout(db, user, 'view'),
    true,
  )
  register(
    'preview_order',
    'Generate a five-minute confirmation. Show the items, address and total, then wait for explicit approval.',
    {},
    { ...cart, ...preview },
    () => checkout(db, user, 'preview'),
  )
  register(
    'place_order',
    'Submit only after explicit approval. If placed=false, show the total and ask again before calling with the replacement confirmation ID.',
    { confirmation_id: confirmation },
    {
      ...cart,
      placed: z.boolean(),
      ...z.object(order).partial().shape,
      ...z.object(preview).partial().shape,
    },
    async (args) => {
      const result = await checkout(db, user, 'place', args)
      return { ...result, placed: Boolean(result.order_id) }
    },
  )
  register(
    'track_order',
    'Track a simulated order owned by the signed-in user.',
    { order_id: orderId },
    { ...cart, ...order },
    (args) => trackOrder(db, user, args.order_id),
    true,
  )
  register(
    'cancel_order',
    'Cancel a user-requested order during its first 60 seconds.',
    { order_id: orderId },
    { ...cart, ...order },
    (args) => cancelOrder(db, user, args.order_id),
  )
  return server
}

export function mcpRouter(db) {
  const router = Router()
  const origins = new Set(
    (process.env.MCP_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  )
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    const origin = req.get('origin')
    if (origin && !origins.has(origin))
      return res.status(403).json({ error: 'Origin not allowed.' })
    if (!db) return res.status(503).json({ error: 'Database unavailable.' })
    res.set('WWW-Authenticate', 'Bearer realm="twiggy"')
    if (!req.get('authorization'))
      return res.status(401).json({ error: 'Bearer token required.' })
    next()
  }, requireUser(db))
  router.post('/', async (req, res) => {
    res.removeHeader('WWW-Authenticate')
    const server = createMcpServer(db, req.userId)
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    })
    res.once('close', () => {
      server.close().catch(() => {})
    })
    await server.connect(transport)
    await transport.handleRequest(req, res, req.body)
  })
  router.all('/', (req, res) => res.set('Allow', 'POST').status(405).end())
  router.use((err, req, res, next) => {
    console.error('MCP transport failed', err.code ?? err.name)
    if (!res.headersSent)
      res.status(500).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32603, message: 'MCP request failed' },
      })
    else res.end()
  })
  return router
}
