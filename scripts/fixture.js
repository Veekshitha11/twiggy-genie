import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import express from 'express'
import { PGlite } from '@electric-sql/pglite'
import { seed } from '../server/catalog.js'
import { accounts } from '../server/auth.js'
import { orders } from '../server/orders.js'
import { chatRouter } from '../server/chat.js'

export async function fixture(config = {}) {
  const db = new PGlite()
  await seed(db)
  for (const n of ['auth', 'orders'])
    await db.exec(
      await readFile(
        new URL('../server/' + n + '.sql', import.meta.url),
        'utf8',
      ),
    )
  const pool = {
    query: db.query.bind(db),
    connect: async () => ({ query: db.query.bind(db), release() {} }),
  }
  const server = express()
    .use(express.json())
    .use('/api', accounts(pool), orders(pool))
    .use('/api/chat', chatRouter(pool, config))
    .listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port + '/api/'
  const user = async (profile) => {
    const thread = randomUUID()
    let token = ''
    async function request(path, body) {
      const r = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + token,
        },
        body: JSON.stringify(body),
      })
      if (!r.ok) throw Error(path + ' failed ' + r.status)
      return r
    }
    token = (await (await request('eval/token', profile)).json()).token
    return {
      request,
      async send(message) {
        const events = (
          await (await request('chat', { message, thread })).text()
        )
          .trim()
          .split('\n')
          .map((s) => JSON.parse(s))
        return { ...events.at(-1), events }
      },
    }
  }
  return {
    user,
    async close() {
      server.close()
      await db.close()
    },
  }
}
