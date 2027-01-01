import { randomUUID } from 'node:crypto'
import { api, body, listen, Problem } from './http.mjs'
import { postgres } from './postgres.mjs'

export function pricing(base, timeout = 1500) {
  return async sku => {
    let response
    try {
      response = await fetch(new URL('/catalog/' + sku, base), {
        signal: AbortSignal.timeout(timeout), redirect: 'error'
      })
      if (response.status === 404) throw new Problem(422, 'unknown sku')
      if (response.ok) {
        const item = await response.json()
        if (item.sku === sku && item.currency === 'PKR' &&
            Number.isSafeInteger(item.unitPaisa) && item.unitPaisa > 0 && item.unitPaisa <= 100000000)
          return item.unitPaisa
      }
    } catch (err) {
      if (err instanceof Problem) throw err
    }
    throw new Problem(503, 'catalog unavailable')
  }
}

export function orders(store, price) {
  return api('orders', async (req, path, send) => {
    if (req.method === 'GET' && /^\/orders\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(path)) {
      const record = await store.byId(path.slice(8))
      if (!record) throw new Problem(404, 'order not found')
      return send(200, record)
    }
    if (path !== '/orders') throw new Problem(404, 'not found')
    if (req.method !== 'POST') throw new Problem(405, 'use POST')
    const key = req.headers['idempotency-key']
    if (!key || !/^[A-Za-z0-9_-]{8,80}$/.test(key))
      throw new Problem(400, 'expected an Idempotency-Key of 8 to 80 safe characters')
    const input = await body(req)
    if (!input || typeof input.sku !== 'string' || !/^[A-Z0-9-]{1,32}$/.test(input.sku) ||
        !Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 20 ||
        Object.keys(input).length !== 2)
      throw new Problem(400, 'expected sku and integer quantity from 1 to 20')
    const { sku, quantity } = input
    const id = randomUUID()
    let order = await store.byKey(key)
    if (!order) {
      const unitPaisa = await price(sku)
      order = await store.insert(key, {
        id, sku, quantity, unitPaisa, totalPaisa: quantity * unitPaisa, currency: 'PKR'
      })
    }
    if (order.sku !== sku || order.quantity !== quantity)
      throw new Problem(409, 'key already used for a different request')
    send(order.id === id ? 201 : 200, order, { location: '/orders/' + order.id })
  }, () => store.ready())
}

if (import.meta.main) {
  const store = postgres()
  const url = new URL(process.env.CATALOG_URL)
  listen(orders(store, pricing(url)), () => store.close())
}
