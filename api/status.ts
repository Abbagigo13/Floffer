// Vercel serverless function: GET /api/status
import { handleStatus } from '../server/http.js'
import { getRunner } from '../server/instance.js'

export function GET(): Promise<Response> {
  return handleStatus(getRunner({ mode: 'serverless' }), { closeAfter: true })
}
