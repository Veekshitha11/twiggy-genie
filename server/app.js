import express from 'express'
import restaurants from '../data/restaurants.json' with { type: 'json' }
import dishes from '../data/dishes.json' with { type: 'json' }

export const app = express()
app.disable('x-powered-by')
app.use(express.json({ limit: '32kb' }))

app.get('/api/health', (req, res) => res.json({ status: 'ok' }))

const cities = [...new Set(restaurants.map(r => r.city))].sort()
const summary = cities.map(city => {
  const ids = new Set(restaurants.filter(r => r.city === city).map(r => r.id))
  return {
    city,
    restaurants: ids.size,
    dishes: dishes.filter(d => ids.has(d.restaurant_id)).length,
  }
})

app.get('/api/catalog/summary', (req, res) => res.json(summary))
app.use('/api', (req, res) => res.status(404).json({ error: 'Unknown endpoint' }))
