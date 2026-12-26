import { readFile } from 'node:fs/promises'

export async function summary(db) {
  const result = await db.query(`
    SELECT r.city, count(DISTINCT r.id)::int AS restaurants, count(d.id)::int AS dishes
    FROM twiggy.restaurants r LEFT JOIN twiggy.dishes d ON d.restaurant_id = r.id
    GROUP BY r.city ORDER BY r.city`)
  return result.rows
}

export async function seed(db) {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8')
  await db.query('BEGIN')
  try {
    await db.exec(schema)
    for (const table of ['restaurants', 'dishes']) {
      const rows = await readFile(new URL('../data/' + table + '.json', import.meta.url), 'utf8')
      await db.query(`INSERT INTO twiggy.${table}
        SELECT * FROM jsonb_populate_recordset(NULL::twiggy.${table}, $1::jsonb)
        ON CONFLICT (id) DO NOTHING`, [rows])
    }
    const cities = await summary(db)
    if (cities.length !== 6 || cities.some(c => c.restaurants !== 20 || c.dishes !== 500)) {
      throw new Error('Unexpected catalog counts')
    }
    await db.query('COMMIT')
    return cities
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  }
}
