import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

export class Problem extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export async function body(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
    throw new Problem(415, 'expected application/json')
  const chunks = []
  let bytes = 0
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > 4096) throw new Problem(413, 'body too large')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new Problem(400, 'invalid JSON')
  }
}

export function api(service, route, ready = async () => true, release = process.env.RELEASE || 'dev') {
  let draining = false
  const server = createServer(async (req, res) => {
    const id = randomUUID()
    const start = Date.now()
    const path = req.url.split('?')[0]
    function send(status, payload, extra = {}) {
      res.writeHead(status, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        'x-request-id': id,
        'x-release': release,
        ...extra
      })
      res.end(JSON.stringify(payload))
      if (!['/health', '/ready'].includes(path) && process.env.NODE_ENV !== 'test')
        console.log(JSON.stringify({ service, release, id, method: req.method, status, ms: Date.now() - start }))
    }
    try {
      if (req.method === 'GET' && path === '/health') return send(200, { service, release })
      if (req.method === 'GET' && path === '/ready') {
        const ok = !draining && process.env.HOLD_READY !== 'true' && await ready()
        return send(ok ? 200 : 503, { ready: ok })
      }
      await route(req, path, send)
    } catch (err) {
      if (err instanceof Problem) return send(err.status, { error: err.message })
      console.error(JSON.stringify({ service, id, code: err.code || err.name }))
      send(503, { error: 'temporarily unavailable' })
    }
  })
  server.headersTimeout = 5000
  server.requestTimeout = 10000
  server.drain = () => { draining = true }
  return server
}

export function listen(server, cleanup = async () => {}) {
  server.listen(Number(process.env.PORT || 8080), '0.0.0.0')
  process.once('SIGTERM', async () => {
    server.drain()
    await delay(3000)
    server.close(async () => { await cleanup() })
  })
}
