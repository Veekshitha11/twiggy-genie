import { readFileSync } from 'node:fs'
import pg from 'pg'

export function connectPool() {
  const { PGHOST, PGUSER, PGPASSWORD } = process.env
  if (!PGHOST && !PGUSER && !PGPASSWORD) return null
  if (!PGHOST || !PGUSER || !PGPASSWORD) throw new Error('Incomplete database settings')
  const pool = new pg.Pool({
    host: PGHOST, user: PGUSER, password: PGPASSWORD,
    database: 'postgres', port: 5432, ssl: {
      rejectUnauthorized: true,
      ca: readFileSync(new URL('./prod-ca-2021.crt', import.meta.url), 'utf8')
    },
    max: 3, connectionTimeoutMillis: 10000
  })
  pool.on('error', error => console.error('Database connection lost', error.code))
  return pool
}
