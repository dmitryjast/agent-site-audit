import type { Payload } from 'payload'
import { notifyWaiting, WAIT_MESSAGES, type WaitReason } from './notify'
import { MAX_ATTEMPTS, processAuditRequest, type ProcessResult } from './processAuditRequest'

// One run of the audit queue, started by cron every ~15 minutes.
//
// Only one run works at a time: a Postgres advisory lock is held for the whole run.
// It lives on one database connection, so if the process dies, Postgres drops the
// connection and the lock with it: nothing stays locked forever.

const COLLECTION = 'audit-requests'
const LOCK_KEY = 6_301_204 // any constant number, unique to this queue
const STALE_AFTER_MS = 15 * 60_000 // "processing" longer than this = the run was killed
const MAX_PER_RUN = 3 // requests per run; with a run every 15 min that is 12 per hour
// Only fresh requests get an automatic report. Older "new" rows (sent before the AI audit
// existed, or while it was switched off) are left for the owner: a report weeks later
// would surprise the person.
const MAX_AGE_MS = 48 * 60 * 60_000
const TIME_BUDGET_MS = 3 * 60_000 // no new audit starts after this
const KEEP_MONTHS = 12 // retention: state it in your privacy policy

export type QueueRunResult =
  | { ran: false; reason: 'locked' }
  | {
      ran: true
      resetStale: number
      retried: number
      deleted: number
      processed: Array<{ id: number } & ProcessResult>
    }

export async function runAuditQueue(payload: Payload): Promise<QueueRunResult> {
  const client = await payload.db.pool.connect()
  try {
    const { rows } = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1) AS locked', [LOCK_KEY])
    if (!rows[0]?.locked) return { ran: false, reason: 'locked' }

    try {
      const deleted = await deleteOld(payload)
      const resetStale = await resetStaleRequests(payload)
      const retried = await retryFailed(payload)
      const processed = await processNew(payload)
      return { ran: true, resetStale, retried, deleted, processed }
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY])
    }
  } finally {
    client.release()
  }
}

// Requests older than 12 months go, whatever their status
async function deleteOld(payload: Payload): Promise<number> {
  const cutoff = new Date()
  cutoff.setUTCMonth(cutoff.getUTCMonth() - KEEP_MONTHS)
  const result = await payload.delete({
    collection: COLLECTION,
    where: { createdAt: { less_than: cutoff.toISOString() } },
    depth: 0,
  })
  return result.docs.length
}

// A run killed mid-audit (deploy, Passenger restart) leaves its request in "processing".
// Back to "new" while tries remain, otherwise "failed".
async function resetStaleRequests(payload: Payload): Promise<number> {
  const stale = await payload.find({
    collection: COLLECTION,
    where: {
      and: [
        { status: { equals: 'processing' } },
        { updatedAt: { less_than: new Date(Date.now() - STALE_AFTER_MS).toISOString() } },
      ],
    },
    select: { attempts: true },
    pagination: false,
    depth: 0,
  })
  for (const doc of stale.docs) {
    const triesLeft = (doc.attempts ?? 0) < MAX_ATTEMPTS
    await payload.update({
      collection: COLLECTION,
      id: doc.id,
      data: triesLeft ? { status: 'new' } : { status: 'failed', error: 'Interrupted: the run stopped mid-audit' },
      depth: 0,
    })
  }
  return stale.docs.length
}

// Failed requests get another try on the next runs, up to MAX_ATTEMPTS in total.
// A saved report is reused, so a retry after a failed email costs nothing.
async function retryFailed(payload: Payload): Promise<number> {
  const result = await payload.update({
    collection: COLLECTION,
    where: { and: [{ status: { equals: 'failed' } }, { attempts: { less_than: MAX_ATTEMPTS } }] },
    data: { status: 'new' },
    depth: 0,
  })
  return result.docs.length
}

// Oldest first. Stops early when the audit is switched off or a limit is reached:
// every other request would be skipped for the same reason.
async function processNew(payload: Payload): Promise<Array<{ id: number } & ProcessResult>> {
  const started = Date.now()
  const processed: Array<{ id: number } & ProcessResult> = []

  while (processed.length < MAX_PER_RUN && Date.now() - started < TIME_BUDGET_MS) {
    const next = await payload.find({
      collection: COLLECTION,
      where: {
        and: [
          { status: { equals: 'new' } },
          { createdAt: { greater_than: new Date(Date.now() - MAX_AGE_MS).toISOString() } },
        ],
      },
      sort: 'createdAt',
      limit: 1,
      select: { url: true, locale: true, error: true },
      depth: 0,
    })
    const request = next.docs[0]
    if (!request) break

    const result = await processAuditRequest(payload, request.id)
    processed.push({ id: request.id, ...result })
    if (result.outcome === 'skipped' && result.reason !== 'not-new') {
      if (result.reason !== 'disabled') await markWaiting(payload, request, result.reason)
      break
    }
  }
  return processed
}

// A limit stops the queue at the same request on every run (every 15 minutes). The reason
// goes into the request's Error field (visible in the admin), and the owner is told only
// when it changes: one message per waiting request, not one per run.
// "disabled" is not reported: the owner switched the audit off on purpose.
async function markWaiting(
  payload: Payload,
  request: { id: number; url: string; locale?: string | null; error?: string | null },
  reason: WaitReason,
): Promise<void> {
  if (request.error === WAIT_MESSAGES[reason]) return
  await payload.update({ collection: COLLECTION, id: request.id, data: { error: WAIT_MESSAGES[reason] }, depth: 0 })
  await notifyWaiting(request, reason)
}
