import { readFileSync } from 'node:fs'
import pg from 'pg'

export function postgres() {
  const tls = process.env.DB_TLS
  if (!['verify-full', 'local-only'].includes(tls)) throw Error('DB_TLS must be explicit')
  const pool = new pg.Pool({
    host: process.env.DB_HOST, port: 5432, database: 'stockroom', user: 'order_writer',
    password: readFileSync('/run/db/password', 'utf8').trim(),
    ssl: tls === 'verify-full'
      ? { rejectUnauthorized: true, ca: readFileSync('/run/db/ca.crt', 'utf8') } : false,
    max: 5, connectionTimeoutMillis: 1500, statement_timeout: 2000, query_timeout: 3000
  })
  pool.on('error', err => console.error(JSON.stringify({ event: 'db_idle_error', code: err.code })))
  async function find(column, value) {
    const result = await pool.query('SELECT payload FROM public.orders WHERE ' + column + ' = $1', [value])
    return result.rows[0]?.payload
  }
  return {
    async ready() {
      await pool.query('SELECT payload FROM public.orders LIMIT 0')
      return true
    },
    byKey: key => find('request_key', key),
    byId: id => find('id', id),
    async insert(key, order) {
      // A concurrent request may win. Read its committed row in a new statement.
      const result = await pool.query(
        'INSERT INTO public.orders (id, request_key, payload) VALUES ($1, $2, $3) ' +
        'ON CONFLICT (request_key) DO NOTHING RETURNING payload',
        [order.id, key, order]
      )
      return result.rows[0]?.payload ?? await find('request_key', key)
    },
    close: () => pool.end()
  }
}
