import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { catalog } from '../src/catalog.mjs'
import { orders, pricing } from '../src/orders.mjs'
import { api } from '../src/http.mjs'

process.env.NODE_ENV = 'test'
async function start(t, server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close(); server.closeAllConnections() })
  return 'http://127.0.0.1:' + server.address().port
}

const sample = { sku: 'USB-C-1M', quantity: 2 }
function submit(url, data = sample, key = 'exercise-123', type = 'application/json') {
  return fetch(url + '/orders', {
    method: 'POST', headers: { 'content-type': type, 'Idempotency-Key': key },
    body: typeof data === 'string' ? data : JSON.stringify(data)
  })
}

function memory() {
  const db = new Map()
  return {
    ready: async () => true,
    byKey: key => db.get(key),
    byId: id => [...db.values()].find(row => row.id === id),
    insert(key, row) {
      if (!db.has(key)) db.set(key, row)
      return db.get(key)
    }
  }
}

test('catalog reports its release and integer prices', async t => {
  const url = await start(t, catalog('canary'))
  const res = await fetch(url + '/catalog')
  assert.equal(res.headers.get('x-release'), 'canary')
  assert.equal((await res.json()).items[0].unitPaisa, 65000)
  assert.equal((await fetch(url + '/catalog/NOPE')).status, 404)
})

test('create, retrieve and replay even after Catalog stops', async t => {
  const backend = catalog()
  const url = await start(t, orders(memory(), pricing(await start(t, backend))))
  const first = await submit(url)
  assert.equal(first.status, 201)
  const row = await first.json()
  assert.equal(row.totalPaisa, 130000)
  assert.equal(row.currency, 'PKR')
  assert.deepEqual(await (await fetch(url + first.headers.get('location'))).json(), row)
  backend.close()
  backend.closeAllConnections()
  const again = await submit(url)
  assert.equal(again.status, 200)
  assert.deepEqual(await again.json(), row)
  assert.equal((await submit(url, { ...sample, quantity: 3 })).status, 409)
  assert.equal((await submit(url, sample, 'new-order-123')).status, 503)
})

test('changing the price or using invalid quantities is rejected', async t => {
  const url = await start(t, orders(memory(), async () => 1))
  for (const quantity of [0, 21, -1, 0.25, '2', null])
    assert.equal((await submit(url, { ...sample, quantity })).status, 400)
  assert.equal((await submit(url, { ...sample, unitPaisa: 0 })).status, 400)
  assert.equal((await submit(url, { ...sample, sku: '../health' })).status, 400)
  assert.equal((await submit(url, sample, '')).status, 400)
})

test('reject wrong media type, broken JSON and oversized bodies', async t => {
  const url = await start(t, orders(memory(), async () => 1))
  assert.equal((await submit(url, sample, 'exercise-123', 'text/plain')).status, 415)
  assert.equal((await submit(url, '{')).status, 400)
  assert.equal((await submit(url, 'x'.repeat(4097))).status, 413)
})

test('unknown SKU cannot create an order', async t => {
  const url = await start(t, orders(memory(), pricing(await start(t, catalog()))))
  assert.equal((await submit(url, { ...sample, sku: 'NONE' })).status, 422)
})

test('untrusted prices and upstream timeouts fail closed', async t => {
  const upstream = await start(t, api('bad', async (_, path, send) => {
    if (path.endsWith('WAIT')) return
    send(200, { sku: 'USB-C-1M', currency: 'PKR', unitPaisa: -100 })
  }))
  const url = await start(t, orders(memory(), pricing(upstream, 100)))
  for (const sku of ['USB-C-1M', 'WAIT'])
    assert.equal((await submit(url, { ...sample, sku })).status, 503)
})

test('readiness tracks storage and shutdown independently of liveness', async t => {
  const db = memory()
  const server = orders(db, async () => 1)
  const url = await start(t, server)
  assert.equal((await fetch(url + '/ready')).status, 200)
  db.ready = async () => false
  assert.equal((await fetch(url + '/ready')).status, 503)
  assert.equal((await fetch(url + '/health')).status, 200)
  db.ready = async () => true
  server.drain()
  assert.equal((await fetch(url + '/ready')).status, 503)
})
