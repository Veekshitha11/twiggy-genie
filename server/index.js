import express from 'express'
import { fileURLToPath } from 'node:url'
import { app } from './app.js'

const dev = process.argv.includes('--dev')
const port = Number(process.env.PORT || 3000)

if (dev) {
  const { createServer } = await import('vite')
  const vite = await createServer({ server: { middlewareMode: true } })
  app.use(vite.middlewares)
} else {
  app.use(express.static(fileURLToPath(new URL('../dist/', import.meta.url))))
}

app.listen(port, dev ? '127.0.0.1' : '0.0.0.0', () => {
  console.log('Twiggy Genie listening on port', port)
})
