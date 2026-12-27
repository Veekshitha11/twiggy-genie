import express from 'express'
import cookieParser from 'cookie-parser'
import { rateLimit } from 'express-rate-limit'
import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { z } from 'zod'

const derive = promisify(scrypt)
const digest = token => createHash('sha256').update(token).digest('hex')
const random = () => randomBytes(32).toString('hex')
const lifetime = 86400000
const cookie = { httpOnly: true, sameSite: 'strict', path: '/', secure: process.env.NODE_ENV === 'production' }
const profile = z.object({
  delivery: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict().optional(),
  city: z.enum(['Bengaluru','Chennai','Delhi','Hyderabad','Mumbai','Pune']),
  address: z.string().trim().min(1).max(300),
  budget: z.number().int().positive().max(1000000),
  diet: z.enum(['veg','jain','eggetarian','nonveg']),
  allergens: z.array(z.string().trim().toLowerCase().min(1).max(60)).max(40)
    .transform(values => [...new Set(values)])
}).strict()
const initial = profile.extend({
  budget: profile.shape.budget.default(500),
  allergens: profile.shape.allergens.default([])
})
const evaluation = initial.extend({ address: z.string().trim().max(300).default('') })
const login = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(12).max(256)
}).strict()
const signup = login.extend({ profile: initial })

async function passwordKey(password, salt) {
  return derive(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 })
}

export function requireUser(db) {
  return async (req, res, next) => {
    const header = req.get('authorization')
    const token = header === undefined ? req.cookies?.twiggy : /^Bearer ([a-f0-9]{64})$/i.exec(header)?.[1]
    const deny = () => res.status(401).json({ error: 'Sign in again.' })
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return deny()
    req.sessionHash = digest(token)
    const { rows } = await db.query(
      'SELECT user_id FROM twiggy.sessions WHERE token_hash=$1 AND expires_at>now()', [req.sessionHash])
    if (!rows.length) return deny()
    req.userId = rows[0].user_id
    next()
  }
}

export function accounts(db) {
  const router = express.Router()
  const limit = rateLimit({ windowMs: 60000, limit: 12, message: { error: 'Try again in a minute.' } })
  router.use(cookieParser(), (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!db) return res.status(503).json({ error: 'Database unavailable.' })
    if (req.method !== 'GET' && (!req.is('application/json') || req.get('sec-fetch-site') === 'cross-site'))
      return res.status(403).json({ error: 'Expected a JSON request.' })
    next()
  })

  function respond(res, token) {
    res.cookie('twiggy', token, { ...cookie, maxAge: lifetime })
    res.json({ token })
  }

  async function create(res, prefs, email = null, hash = null) {
    const token = random()
    const { city, address, budget, diet, allergens } = prefs
    await db.query(`WITH account AS (
      INSERT INTO twiggy.users(email,password_hash) VALUES ($1,$2) RETURNING id
    ), prefs AS (
      INSERT INTO twiggy.profiles(user_id,city,address,budget,diet,allergens,delivery)
      SELECT id,$3,$4,$5,$6,$7,$9::jsonb FROM account RETURNING user_id
    ) INSERT INTO twiggy.sessions(token_hash,user_id,expires_at)
      SELECT $8,user_id,now()+interval '24 hours' FROM prefs`,
      [email, hash, city, address, budget, diet, allergens, digest(token), JSON.stringify(prefs.delivery ?? null)])
    if (email === null) return res.json({ token })
    respond(res, token)
  }

  router.post('/eval/token', rateLimit({ windowMs: 60000, limit: 120 }), async (req, res) => {
    await create(res, evaluation.parse(req.body))
  })
  router.post('/auth/signup', limit, async (req, res) => {
    const { email, password, profile } = signup.parse(req.body)
    const salt = random()
    const key = await passwordKey(password, salt)
    await create(res, profile, email, salt + ':' + key.toString('hex'))
  })
  router.post('/auth/login', limit, async (req, res) => {
    const { email, password } = login.parse(req.body)
    const { rows: [user] } = await db.query('SELECT id,password_hash FROM twiggy.users WHERE email=$1', [email])
    const [salt, expected] = user?.password_hash.split(':') ?? [random(), '']
    const key = await passwordKey(password, salt)
    if (!user || !timingSafeEqual(key, Buffer.from(expected, 'hex')))
      return res.status(401).json({ error: 'Incorrect email or password.' })
    const token = random()
    await db.query("INSERT INTO twiggy.sessions VALUES ($1,$2,now()+interval '24 hours')", [digest(token), user.id])
    respond(res, token)
  })
  const auth = requireUser(db)
  router.post('/auth/logout', auth, async (req, res) => {
    await db.query('DELETE FROM twiggy.sessions WHERE token_hash=$1', [req.sessionHash])
    res.clearCookie('twiggy', cookie).json({ ok: true })
  })
  router.get('/profile', auth, async (req, res) => {
    const { rows } = await db.query('SELECT city,address,budget,diet,allergens,delivery FROM twiggy.profiles WHERE user_id=$1', [req.userId])
    if (!rows[0].delivery) delete rows[0].delivery
    res.json(rows[0])
  })
  router.put('/profile', auth, async (req, res) => {
    const p = profile.parse(req.body)
    await db.query('UPDATE twiggy.profiles SET city=$1,address=$2,budget=$3,diet=$4,allergens=$5,delivery=$7::jsonb WHERE user_id=$6',
      [p.city,p.address,p.budget,p.diet,p.allergens,req.userId,JSON.stringify(p.delivery ?? null)])
    res.json(p)
  })
  router.use((err, req, res, next) => {
    if (err instanceof z.ZodError) return res.status(400).json({ error: 'Check ' + err.issues[0].path.join('.') + ' and try again.' })
    if (err.code === '23505') return res.status(409).json({ error: 'Account unavailable. Try signing in.' })
    console.error('Account request failed', err.code)
    res.status(500).json({ error: 'Account request failed.' })
  })
  return router
}
