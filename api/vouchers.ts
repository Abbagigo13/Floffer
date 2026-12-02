// Vercel serverless function: GET /api/vouchers?address=<FLOP address>
import { handleVouchers } from '../server/http.js'

export function GET(req: Request): Promise<Response> {
  return handleVouchers(req)
}
