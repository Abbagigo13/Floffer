// Long-running runner for local use and Render (Docker). Works under Bun or Node.
//   bun run server
import { createServer } from 'node:http'
import { handleHealth, handleStatus, handleTick, handleVouchers, json } from './http.js'
import { getRunner } from './instance.js'

const port = Number(process.env.PORT) || 3001
const statePath = process.env.RUNNER_STATE_PATH || './data/runner-state.json'
const SCHEDULE_MS = 30_000

const runner = getRunner({ mode: 'server', statePath })

async function route(req: Request): Promise<Response> {
  const { pathname } = new URL(req.url)
  if (pathname === '/healthz') return handleHealth()
  if (pathname === '/api/status' && req.method === 'GET') return handleStatus(runner)
  if (pathname === '/api/vouchers' && req.method === 'GET') return handleVouchers(req)
  if (pathname === '/api/tick' && (req.method === 'GET' || req.method === 'POST')) return handleTick(req, runner)
  return json({ ok: false, error: 'Not found' }, 404)
}

const server = createServer((nodeReq, nodeRes) => {
  const host = nodeReq.headers.host ?? 'localhost'
  const headers = new Headers()
  for (const [k, v] of Object.entries(nodeReq.headers)) if (typeof v === 'string') headers.set(k, v)
  const req = new Request(`http://${host}${nodeReq.url ?? '/'}`, { method: nodeReq.method, headers })
  route(req)
    .catch(() => json({ ok: false, error: 'Internal error' }, 500))
    .then(async (res) => {
      nodeRes.writeHead(res.status, Object.fromEntries(res.headers))
      nodeRes.end(await res.text())
    })
    .catch(() => nodeRes.end())
})

server.listen(port, () => {
  console.log(`[runner] listening on :${port}, ${runner.config.tasks.length} task(s), wallet ${runner.configured ? 'configured' : 'NOT configured'}`)
  for (const e of runner.config.errors) console.warn(`[runner] config: ${e}`)
})

// Built-in scheduler. On hosts that sleep (Render free), also call /api/tick from an external pinger.
if (runner.configured) {
  const run = () => runner.tick().catch((e: unknown) => console.warn('[runner] tick failed:', e instanceof Error ? e.message : 'unknown'))
  setTimeout(run, 5_000)
  setInterval(run, SCHEDULE_MS)
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void runner.close().finally(() => process.exit(0))
  })
}
