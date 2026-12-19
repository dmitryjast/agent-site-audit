'use server'

import { createHmac } from 'node:crypto'
import config from '@payload-config'
import { normalizeSiteUrl } from 'agent-site-audit'
import { headers } from 'next/headers'
import { getPayload, type Payload } from 'payload'
import { notifyNewRequest } from '@/ai/adapters/payload/audit/notify'

// The form's Server Action: validates, applies abuse limits and stores the request.
// It never runs the audit itself: an audit takes ~20–60 s, the queue (cron) does it.

export type AuditFormResult = { ok: true } | { ok: false; error: 'url' | 'email' | 'limit' | 'server' }

const LOCALES = ['en', 'es'] as const
const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000 // the same site + email: stored once a day
// Someone could type another person's email and make you send them report after report
const LIMIT_WINDOW_MS = 24 * 60 * 60 * 1000
const MAX_PER_EMAIL = 2
const MAX_PER_IP = 3

const URL_PATTERN = /^\S+\.\S+$/ // "example.com" or "https://example.com/page"
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export async function submitAudit(formData: FormData): Promise<AuditFormResult> {
  // Honeypot: a hidden field people never fill. A bot did → pretend success.
  if (formData.get('company_site')) return { ok: true }

  const rawUrl = String(formData.get('url') ?? '').trim()
  const email = String(formData.get('email') ?? '').trim().toLowerCase()
  const locale = LOCALES.find((item) => item === formData.get('locale')) ?? 'en'

  // Never trust the browser: validate again on the server
  if (rawUrl.length > 500 || !URL_PATTERN.test(rawUrl)) return { ok: false, error: 'url' }
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) return { ok: false, error: 'email' }
  const url = normalizeSiteUrl(rawUrl) // "example.com" and "https://example.com" are one site

  try {
    const payload = await getPayload({ config })

    const since = (ms: number) => ({ createdAt: { greater_than: new Date(Date.now() - ms).toISOString() } })
    const duplicate = await payload.count({
      collection: 'audit-requests',
      where: { and: [{ url: { equals: url } }, { email: { equals: email } }, since(DUPLICATE_WINDOW_MS)] },
    })
    if (duplicate.totalDocs > 0) return { ok: true }

    const ipHash = hashIp(await clientIp())
    if (await overLimit(payload, email, ipHash)) return { ok: false, error: 'limit' }

    const request = await payload.create({
      collection: 'audit-requests',
      data: { url, email, locale, status: 'new', ipHash },
    })
    await notifyNewRequest(request) // never throws: cannot fail the submit
    return { ok: true }
  } catch (error) {
    console.error('Audit request could not be saved', error)
    return { ok: false, error: 'server' }
  }
}

async function overLimit(payload: Payload, email: string, ipHash: string | null): Promise<boolean> {
  const since = { createdAt: { greater_than: new Date(Date.now() - LIMIT_WINDOW_MS).toISOString() } }
  const byEmail = await payload.count({
    collection: 'audit-requests',
    where: { and: [{ email: { equals: email } }, since] },
  })
  if (byEmail.totalDocs >= MAX_PER_EMAIL) return true
  if (!ipHash) return false
  const byIp = await payload.count({
    collection: 'audit-requests',
    where: { and: [{ ipHash: { equals: ipHash } }, since] },
  })
  return byIp.totalDocs >= MAX_PER_IP
}

// Behind a proxy the visitor's address is the first entry of X-Forwarded-For.
// Trust it only if your hosting's proxy sets it (otherwise a client can forge it).
async function clientIp(): Promise<string | null> {
  const list = await headers()
  const forwarded = list.get('x-forwarded-for')?.split(',')[0]?.trim()
  return forwarded || list.get('x-real-ip') || null
}

// The IP itself is never stored: an HMAC with the server secret. Equal hashes = same IP,
// the address cannot be read back.
function hashIp(ip: string | null): string | null {
  const secret = process.env.PAYLOAD_SECRET
  if (!ip || !secret) return null
  return createHmac('sha256', secret).update(ip).digest('hex')
}
