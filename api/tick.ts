// Vercel serverless function: GET or POST /api/tick (needs "Authorization: Bearer <RUNNER_SECRET>").
// Vercel Cron sends CRON_SECRET this way automatically; external pingers can send the same header.
import { handleTick } from '../server/http.js'
import { getRunner } from '../server/instance.js'

const run = (req: Request): Promise<Response> => handleTick(req, getRunner({ mode: 'serverless' }), { closeAfter: true })

export const GET = run
export const POST = run
