import { escapeHtml, notifyOwner } from '@/lib/telegram'
import { auditConfig } from './config'

// Owner notifications about audit requests, sent to Telegram.
//
// PRIVACY: the client's email address is never included: only the site, the language and
// a link to the request in the admin (behind the login). Error texts are passed through
// withoutEmails(), since an SMTP error can quote the recipient address.

type RequestRef = { id: number; url: string; locale?: string | null }

export type WaitReason = 'no-api-key' | 'daily-limit' | 'monthly-budget'

// The text stored in the request's Error field while it waits, and shown in Telegram once
export const WAIT_MESSAGES: Record<WaitReason, string> = {
  'daily-limit': 'Waiting: the daily limit of AI reports is reached (AUDIT_DAILY_LIMIT). It runs automatically tomorrow.',
  'monthly-budget': 'Waiting: the monthly AI budget is used up (AUDIT_MONTHLY_BUDGET_USD). Raise it or wait for next month.',
  'no-api-key': 'Waiting: the AI API key is missing on the server (environment variables).',
}

export function notifyNewRequest(request: RequestRef) {
  return notifyOwner(`🆕 <b>New audit request</b> #${request.id}\n${line(request)}\n${adminLink(request.id)}`)
}

export function notifySent(request: RequestRef, details: { costUsd: number; durationMs?: number | null; reused: boolean }) {
  const cost = details.reused ? 'saved report resent' : `$${details.costUsd.toFixed(4)}`
  const time = details.durationMs ? ` · ${Math.round(details.durationMs / 1000)} s` : ''
  return notifyOwner(`✅ <b>Report sent</b> #${request.id}\n${line(request)} · ${cost}${time}\n${adminLink(request.id)}`)
}

export function notifyFailed(request: RequestRef, details: { error: string; attempt: number; maxAttempts: number }) {
  const next = details.attempt < details.maxAttempts ? 'will retry on the next run' : 'no more automatic retries'
  return notifyOwner(
    `❌ <b>Audit failed</b> #${request.id} (attempt ${details.attempt}/${details.maxAttempts}, ${next})\n` +
      `${line(request)}\n<code>${escapeHtml(withoutEmails(details.error).slice(0, 500))}</code>\n${adminLink(request.id)}`,
  )
}

export function notifyWaiting(request: RequestRef, reason: WaitReason) {
  return notifyOwner(`⏸ <b>Audit waiting</b> #${request.id}\n${line(request)}\n${WAIT_MESSAGES[reason]}\n${adminLink(request.id)}`)
}

function line({ url, locale }: RequestRef): string {
  return `${escapeHtml(domain(url))}${locale ? ` · ${locale.toUpperCase()}` : ''}`
}

function domain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function adminLink(id: number): string {
  return `<a href="${auditConfig.siteUrl}/admin/collections/audit-requests/${id}">Open in admin</a>`
}

export function withoutEmails(text: string): string {
  return text.replace(/[^\s<>()"',;:]+@[^\s<>()"',;:]+\.[a-z]{2,}/gi, '[email]')
}
