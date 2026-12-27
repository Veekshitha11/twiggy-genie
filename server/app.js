import { chatRouter } from './chat.js'
import { voiceRouter } from './voice.js'
import { mcpRouter } from './mcp.js'
import { orders } from './orders.js'
import { restaurants as restaurantRoutes } from './restaurants.js'
import { accounts } from './auth.js'
import express from 'express'
import { connectPool } from './db.js'
import { summary as databaseSummary } from './catalog.js'
import restaurants from '../data/restaurants.json' with { type: 'json' }
import dishes from '../data/dishes.json' with { type: 'json' }

export const app = express()
app.disable('x-powered-by')
app.use(express.json({ limit: '32kb' }))

app.get('/api/health', (req, res) => res.json({ status: 'ok' }))

const cities = [...new Set(restaurants.map((r) => r.city))].sort()
const summary = cities.map((city) => {
  const ids = new Set(
    restaurants.filter((r) => r.city === city).map((r) => r.id),
  )
  return {
    city,
    restaurants: ids.size,
    dishes: dishes.filter((d) => ids.has(d.restaurant_id)).length,
  }
})

const pool = connectPool()
app.get('/api/catalog/summary', async (req, res) => {
  try {
    const cities = pool ? await databaseSummary(pool) : summary
    res.set('X-Catalog-Source', pool ? 'postgres' : 'json').json(cities)
  } catch {
    res
      .status(503)
      .json({ error: 'Catalog unavailable. Check database setup.' })
  }
})
app.use('/mcp', mcpRouter(pool))
app.use('/api/voice', voiceRouter(pool))
app.use('/api', accounts(pool))
app.use('/api/restaurants', restaurantRoutes(pool))
app.use('/api', orders(pool))
app.use('/api/chat', chatRouter(pool))
app.use('/api', (req, res) =>
  res.status(404).json({ error: 'Unknown endpoint' }),
)
