// Messages to the site owner through the Telegram bot (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID).
//
// Only ever sends to the one chat in TELEGRAM_CHAT_ID: anyone can find the bot and write to
// it, but the site never reads those messages and never answers them.
//
// Never throws: a notification must not break what triggered it (a form submit, an audit).
// Without the variables (local development) the message is only written to the log.

import { lookup } from 'node:dns'
import { Agent, fetch } from 'undici'

const TIMEOUT_MS = 10_000
const MAX_LENGTH = 4000 // Telegram's limit is 4096 characters
// Network errors and Telegram's 429/5xx are retried: a single "fetch failed" would
// otherwise lose the message. Pauses before the 2nd and the 3rd try.
const RETRY_DELAYS_MS = [1_000, 3_000]

// IPv4 only. Some hosts have no working IPv6 (check: `curl -6 https://api.telegram.org`),
// and api.telegram.org has both addresses: a connection that picks IPv6 there fails
// with "fetch failed". The DNS lookup for this agent returns IPv4 addresses only.
const ipv4Agent = new Agent({
  connect: {
    lookup: (hostname, options, callback) => lookup(hostname, { ...options, family: 4 }, callback),
  },
})

export async function notifyOwner(html: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN
  const chatId = process.env.TELEGRAM_CHAT_ID
  if (!token || !chatId) {
    console.info(`Telegram not configured — message not sent:\n${html}`)
    return
  }

  const body = JSON.stringify({
    chat_id: chatId,
    text: html.slice(0, MAX_LENGTH),
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
  })

  for (let attempt = 0; ; attempt++) {
    let problem: string
    try {
      const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        dispatcher: ipv4Agent,
      })
      if (response.ok) return
      // The body explains the reason ("chat not found", "bot was blocked by the user");
      // the URL is never logged: it contains the token
      problem = `${response.status} ${await response.text()}`
      const retryable = response.status === 429 || response.status >= 500
      if (!retryable) return logFailure(problem, attempt)
    } catch (error) {
      problem = describe(error)
    }

    const delay = RETRY_DELAYS_MS[attempt]
    if (delay === undefined) return logFailure(problem, attempt)
    await new Promise((resolve) => setTimeout(resolve, delay))
  }
}

function logFailure(problem: string, attempt: number): void {
  console.error(`Telegram message failed after ${attempt + 1} attempt(s): ${problem}`)
}

// fetch hides the real reason behind "fetch failed": the code (ETIMEDOUT, ECONNRESET,
// EAI_AGAIN, ENETUNREACH…) is in error.cause, sometimes nested once more
function describe(error: unknown): string {
  const parts: string[] = []
  for (let current = error, depth = 0; current && depth < 3; depth++) {
    const { message, code } = current as { message?: string; code?: string }
    parts.push([code, message].filter(Boolean).join(' '))
    current = (current as { cause?: unknown }).cause
  }
  return parts.filter(Boolean).join(' ← ')
}

// Text inserted into a message must not be read as Telegram HTML
export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
