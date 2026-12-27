import express from 'express'
import cookieParser from 'cookie-parser'
import { rateLimit } from 'express-rate-limit'
import { requireUser } from './auth.js'

const formats = new Map([['audio/webm','webm'],['audio/mp4','mp4'],['audio/ogg','ogg'],['audio/wav','wav']])

export function voiceRouter(db, config = {}) {
  const key = config.key ?? process.env.GROQ_API_KEY
  const model = config.model || process.env.GROQ_WHISPER_MODEL || 'whisper-large-v3-turbo'
  const router = express.Router()
  router.use(cookieParser(), (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!db) return res.status(503).json({ error: 'Database unavailable.' })
    if (req.get('sec-fetch-site') === 'cross-site')
      return res.status(403).json({ error: 'Cross-site request rejected.' })
    next()
  }, requireUser(db))
  router.get('/', (req, res) => res.json({ whisper: Boolean(key) }))
  router.post('/', rateLimit({ windowMs: 60000, limit: 10, message: { error: 'Try again in a minute.' } }),
    (req, res, next) => {
      if (!key) return res.status(503).json({ error: 'Whisper is not configured.' })
      if (req.get('x-twiggy-voice') !== '1') return res.status(403).json({ error: 'Use the voice control.' })
      if (!formats.has(req.get('content-type')?.split(';')[0]))
        return res.status(415).json({ error: 'Unsupported audio format.' })
      next()
    },
    express.raw({ type: () => true, limit: '4mb', inflate: false }),
    async (req, res) => {
      if (!Buffer.isBuffer(req.body) || !req.body.length)
        return res.status(400).json({ error: 'Empty recording. Please try again.' })
      const type = req.get('content-type').split(';')[0]
      const form = new FormData()
      form.set('file', new Blob([req.body], { type }), 'voice.' + formats.get(type))
      form.set('model', model)
      form.set('response_format', 'json')
      form.set('temperature', '0')
      const controller = new AbortController()
      res.once('close', () => controller.abort())
      try {
        const response = await (config.fetch ?? fetch)('https://api.groq.com/openai/v1/audio/transcriptions', {
          method: 'POST', headers: { Authorization: 'Bearer ' + key },
          body: form, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
        })
        if (response.status === 429) return res.status(429).json({ error: 'Whisper is rate limited. Type or retry later.' })
        if (!response.ok) return res.status(502).json({ error: response.status === 401
          ? 'Groq rejected the server key.' : 'Whisper could not transcribe this recording.' })
        const data = await response.json()
        const text = typeof data.text === 'string' ? data.text.trim() : ''
        if (!text) return res.status(422).json({ error: 'No speech transcribed. Please try again.' })
        if (text.length > 600) return res.status(422).json({ error: 'Try a shorter request.' })
        res.json({ text })
      } catch {
        if (!res.destroyed) res.status(502).json({ error: 'Whisper unavailable. Type or retry later.' })
      }
    })
  router.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Recording exceeds 4 MB.' })
    res.status(503).json({ error: 'Voice input unavailable.' })
  })
  return router
}
