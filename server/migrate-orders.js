import { readFile } from 'node:fs/promises'
import { connectPool } from './db.js'

const pool = connectPool()
if (!pool) throw new Error('Missing database configuration')
try {
  await pool.query(await readFile(new URL('./orders.sql', import.meta.url), 'utf8'))
  console.log('Cart and order tables ready')
} finally {
  await pool.end()
}
