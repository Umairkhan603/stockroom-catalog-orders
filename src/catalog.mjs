import { api, listen, Problem } from './http.mjs'

const items = [
  { sku: 'USB-C-1M', name: 'USB-C cable, 1 m', unitPaisa: 65000 },
  { sku: 'STAND-01', name: 'Laptop stand', unitPaisa: 285000 }
]

export function catalog(release) {
  return api('catalog', async (req, path, send) => {
    if (req.method !== 'GET') throw new Problem(405, 'use GET')
    if (path === '/catalog') return send(200, { items, currency: 'PKR' })
    const item = items.find(row => path === '/catalog/' + row.sku)
    if (!item) throw new Problem(404, 'item not found')
    send(200, { ...item, currency: 'PKR' })
  }, undefined, release)
}

if (import.meta.main) listen(catalog())
