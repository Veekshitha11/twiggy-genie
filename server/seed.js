import { connectPool } from './db.js'
import { seed } from './catalog.js'

const pool = connectPool()
if (!pool) throw new Error('Set up .env first. See README.md.')
let client
try {
  client = await pool.connect()
  console.table(await seed({
    query: client.query.bind(client),
    exec: sql => client.query(sql)
  }))
} catch (error) {
  console.error('Import failed:', error.code || error.message)
  process.exitCode = 1
} finally {
  client?.release()
  await pool.end()
}
