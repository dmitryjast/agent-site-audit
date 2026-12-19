import { timingSafeEqual } from 'node:crypto'
import config from '@payload-config'
import { after } from 'next/server'
import { getPayload } from 'payload'
import { runAuditQueue } from '@/ai/adapters/payload/audit/runAuditQueue'

// Cron trigger for the audit queue: POST with "Authorization: Bearer <CRON_SECRET>".
//
// Works on any hosting with cron, including shared hosting where only the standalone
// Next build runs (no CLI scripts): cron calls the running app.
//
//   */15 * * * *  curl -fsS -X POST -H @$HOME/.audit-cron-header https://your-site.example/api/cron/audit > /dev/null
//
// ~/.audit-cron-header (chmod 600) holds one line: Authorization: Bearer <CRON_SECRET>,
// so the secret never appears in the crontab or the process list. The answer comes back at once and the queue runs after it (`after()`):
// an audit takes minutes, longer than a proxy waits for a response.

export const dynamic = 'force-dynamic'

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET
  if (!secret) return Response.json({ error: 'Cron is not configured' }, { status: 503 })
  if (!isAuthorized(request.headers.get('authorization'), secret)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const payload = await getPayload({ config })
  after(async () => {
    try {
      const result = await runAuditQueue(payload)
      payload.logger.info({ result }, 'Audit queue run')
    } catch (error) {
      payload.logger.error({ err: error }, 'Audit queue run failed')
    }
  })
  return Response.json({ started: true }, { status: 202 })
}

// Constant-time comparison, so the secret cannot be guessed from response timing
function isAuthorized(header: string | null, secret: string): boolean {
  const given = Buffer.from(header ?? '')
  const expected = Buffer.from(`Bearer ${secret}`)
  return given.length === expected.length && timingSafeEqual(given, expected)
}
