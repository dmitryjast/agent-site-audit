import * as tls from 'node:tls'
import { tool } from 'ai'
import * as cheerio from 'cheerio'
import { z } from 'zod'
import { safeFetch, safeLookup } from '../../net/safeFetch'
import { extractPage, fetchHtml, readLimited, type PageSnapshot } from '../page/fetchPage'

// Tools the model may call during an audit. The model decides WHICH checks to run;
// the code decides WHERE they go: every tool is bound to the audited site, and the only
// URL the model can pass is one of the site's own links (an enum). So a prompt injection
// on the page cannot make the server fetch an arbitrary address.
//
// Each tool returns a short summary, not raw responses: tool results go back into the
// model's context and are paid for as input tokens on every following step.

export type AuditToolsContext = {
  page: PageSnapshot // the homepage already loaded by runAudit
  pageSpeedApiKey?: string // optional; without it Google's anonymous quota is small
  userAgent?: string
}

const TIMEOUT_MS = 10_000
const PAGESPEED_TIMEOUT_MS = 60_000 // PageSpeed runs a real Lighthouse test: 10–40 s
const MAX_TEXT_BYTES = 1_000_000
const MAX_INNER_PAGES = 15

export function createAuditTools({ page, pageSpeedApiKey, userAgent = 'SiteAuditBot/1.0' }: AuditToolsContext) {
  const pageUrl = page.http.finalUrl
  const { origin, hostname } = new URL(pageUrl)
  const innerPages = page.links.internalSample
    .filter((url) => url !== pageUrl && url !== `${origin}/`)
    .slice(0, MAX_INNER_PAGES)

  const tools = {
    check_robots: tool({
      description:
        'Read the site robots.txt: is it present, does it block the whole site or AI crawlers, which sitemaps it lists.',
      inputSchema: z.object({}),
      execute: () => safely(() => checkRobots(origin, userAgent)),
    }),

    check_sitemap: tool({
      description:
        'Find and read the XML sitemap (from robots.txt or /sitemap.xml): is it present, how many URLs, how fresh.',
      inputSchema: z.object({}),
      execute: () => safely(() => checkSitemap(origin, userAgent)),
    }),

    check_https: tool({
      description:
        'Check the SSL certificate (valid, issuer, days until expiry) and whether http:// redirects to https://.',
      inputSchema: z.object({}),
      execute: () => safely(() => checkHttps(hostname)),
    }),

    check_speed: tool({
      description:
        'Measure real mobile load speed with Google PageSpeed Insights (Lighthouse): performance score, LCP, CLS, TBT and the biggest savings. Slow (up to a minute) — call it once.',
      inputSchema: z.object({}),
      execute: () => safely(() => checkSpeed(pageUrl, pageSpeedApiKey)),
    }),
  }

  if (innerPages.length === 0) return tools

  return {
    ...tools,
    load_inner_page: tool({
      description:
        'Load one inner page of the site and get its summary. Pick pages a buyer looks for: services, pricing, cases/portfolio, about, contact. Use it for at most 2 pages.',
      // An enum, not a free string: the model can only choose among the site's own links
      inputSchema: z.object({ url: z.enum(innerPages as [string, ...string[]]) }),
      execute: ({ url }) => safely(() => loadInnerPage(url, userAgent)),
    }),
  }
}

// A failed check is a result too ("no sitemap", "timeout"): return it to the model
// as data instead of throwing, so the audit continues with the other checks.
async function safely<T>(check: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await check()
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

async function fetchText(url: string, userAgent: string, timeoutMs = TIMEOUT_MS) {
  const { response } = await safeFetch(url, { timeoutMs, headers: { 'user-agent': userAgent } })
  return { status: response.status, ok: response.ok, text: await readLimited(response, MAX_TEXT_BYTES) }
}

// --- robots.txt -----------------------------------------------------------------------

const AI_CRAWLERS = ['GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended']

async function checkRobots(origin: string, userAgent: string) {
  const { status, ok, text } = await fetchText(`${origin}/robots.txt`, userAgent)
  if (!ok) return { found: false, status }

  // Group rules by user-agent: consecutive "User-agent" lines share the rules below them
  const groups: { agents: string[]; disallow: string[] }[] = []
  const sitemaps: string[] = []
  let current: { agents: string[]; disallow: string[] } | null = null
  let lastWasAgent = false

  for (const rawLine of text.split('\n')) {
    const line = rawLine.split('#')[0].trim()
    const colon = line.indexOf(':')
    if (colon === -1) continue
    const key = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()

    if (key === 'sitemap') {
      sitemaps.push(value)
    } else if (key === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], disallow: [] }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
      lastWasAgent = true
      continue
    } else if (key === 'disallow' && current && value) {
      current.disallow.push(value)
    }
    lastWasAgent = false
  }

  const blocksAll = (agent: string) =>
    groups.some((group) => group.agents.includes(agent.toLowerCase()) && group.disallow.includes('/'))

  return {
    found: true,
    blocksWholeSite: blocksAll('*'),
    aiCrawlersBlocked: AI_CRAWLERS.filter(blocksAll),
    disallowForAll: groups.filter((group) => group.agents.includes('*')).flatMap((group) => group.disallow).slice(0, 10),
    sitemaps: sitemaps.slice(0, 5),
  }
}

// --- sitemap.xml ----------------------------------------------------------------------

async function checkSitemap(origin: string, userAgent: string) {
  // The sitemap address: from robots.txt if listed there, otherwise the usual place
  const robots = await fetchText(`${origin}/robots.txt`, userAgent).catch(() => null)
  const listed = robots?.ok
    ? robots.text.match(/^\s*sitemap:\s*(\S+)/im)?.[1]
    : undefined
  const sitemapUrl = listed ?? `${origin}/sitemap.xml`

  const { status, ok, text } = await fetchText(sitemapUrl, userAgent)
  if (!ok) return { found: false, url: sitemapUrl, status, listedInRobots: Boolean(listed) }

  const $ = cheerio.load(text, { xml: true })
  const childSitemaps = $('sitemapindex > sitemap > loc').map((_, el) => $(el).text().trim()).get()

  // A sitemap index points to other sitemaps: read the first one to estimate the size
  if (childSitemaps.length > 0) {
    const first = await fetchText(childSitemaps[0], userAgent).catch(() => null)
    const firstUrls = first?.ok ? cheerio.load(first.text, { xml: true })('urlset > url').length : null
    return {
      found: true,
      url: sitemapUrl,
      listedInRobots: Boolean(listed),
      type: 'index',
      childSitemaps: childSitemaps.length,
      urlsInFirstChild: firstUrls,
    }
  }

  const lastmods = $('urlset > url > lastmod')
    .map((_, el) => $(el).text().trim())
    .get()
    .filter(Boolean)
    .sort()

  return {
    found: true,
    url: sitemapUrl,
    listedInRobots: Boolean(listed),
    type: 'urlset',
    urlCount: $('urlset > url').length,
    newestLastmod: lastmods.at(-1) ?? null,
  }
}

// --- HTTPS ----------------------------------------------------------------------------

async function checkHttps(hostname: string) {
  const certificate = await new Promise<tls.PeerCertificate & { authorized: boolean; authError: string | null }>(
    (resolve, reject) => {
      // rejectUnauthorized: false lets us read a broken certificate and report why it is broken
      // safeLookup: the same private-address check as safeFetch, for this raw TLS socket
      const socket = tls.connect({
        host: hostname,
        port: 443,
        servername: hostname,
        rejectUnauthorized: false,
        lookup: safeLookup,
      })
      socket.setTimeout(TIMEOUT_MS, () => socket.destroy(new Error('TLS connection timed out')))
      socket.once('secureConnect', () => {
        const cert = socket.getPeerCertificate()
        resolve({
          ...cert,
          authorized: socket.authorized,
          authError: socket.authorizationError ? String(socket.authorizationError) : null,
        })
        socket.end()
      })
      socket.once('error', reject)
    },
  )

  const validTo = new Date(certificate.valid_to)
  const daysLeft = Math.floor((validTo.getTime() - Date.now()) / 86_400_000)

  // Does plain http:// send visitors to https://?
  let httpRedirectsToHttps: boolean | null = null
  try {
    const { response } = await safeFetch(`http://${hostname}/`, { timeoutMs: TIMEOUT_MS, maxRedirects: 0 })
    await response.body?.cancel()
    httpRedirectsToHttps =
      response.status >= 300 && response.status < 400 &&
      (response.headers.get('location') ?? '').startsWith('https://')
  } catch {
    httpRedirectsToHttps = null // port 80 closed or unreachable: unknown
  }

  return {
    certificateValid: certificate.authorized,
    certificateError: certificate.authError,
    issuer: certificate.issuer?.O ?? certificate.issuer?.CN ?? null,
    expires: validTo.toISOString().slice(0, 10),
    daysLeft,
    httpRedirectsToHttps,
  }
}

// --- PageSpeed Insights ---------------------------------------------------------------

type LighthouseAudit = {
  title?: string
  score?: number | null
  displayValue?: string
  numericValue?: number
  details?: { overallSavingsMs?: number }
}

// The parts of the PageSpeed Insights v5 answer the audit reads
type FieldEntry = { percentile: number; category?: string }
type PageSpeedResponse = {
  lighthouseResult?: {
    audits?: Record<string, LighthouseAudit>
    categories?: { performance?: { score?: number | null } }
  }
  loadingExperience?: {
    overall_category?: string
    metrics?: Record<string, FieldEntry | undefined>
  }
}

async function checkSpeed(url: string, apiKey?: string) {
  const params = new URLSearchParams({ url, strategy: 'mobile', category: 'performance' })
  if (apiKey) params.set('key', apiKey)

  const response = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${params}`, {
    signal: AbortSignal.timeout(PAGESPEED_TIMEOUT_MS),
  })
  if (!response.ok) {
    return { measured: false, error: `PageSpeed API answered ${response.status}${response.status === 429 ? ' (quota exceeded)' : ''}` }
  }

  const data = (await response.json()) as PageSpeedResponse
  const audits: Record<string, LighthouseAudit> = data.lighthouseResult?.audits ?? {}
  // Value + rating. Ratings come from Google, not from the model: models misjudge thresholds
  // (e.g. call an LCP of 2.8 s "good" while Core Web Vitals say "needs improvement").
  const metric = (id: string) => {
    const audit = audits[id]
    if (!audit?.displayValue) return null
    return { value: audit.displayValue, rating: labRating(audit.score) }
  }

  // The biggest possible time savings Lighthouse found
  const biggestSavings = Object.values(audits)
    .filter((audit) => (audit.details?.overallSavingsMs ?? 0) > 100 && (audit.score ?? 1) < 0.9)
    .sort((a, b) => (b.details?.overallSavingsMs ?? 0) - (a.details?.overallSavingsMs ?? 0))
    .slice(0, 3)
    .map((audit) => ({ title: audit.title, savingsMs: Math.round(audit.details?.overallSavingsMs ?? 0) }))

  // Real-user data (Chrome UX Report) exists only for sites with enough traffic
  const field = data.loadingExperience?.metrics
  const fieldMetric = (key: string, scale = 1) => {
    const entry = field?.[key]
    if (!entry) return null
    return { value: entry.percentile / scale, rating: fieldRating(entry.category) }
  }
  const realUsers = field
    ? {
        overall: fieldRating(data.loadingExperience?.overall_category),
        lcpMs: fieldMetric('LARGEST_CONTENTFUL_PAINT_MS'),
        cls: fieldMetric('CUMULATIVE_LAYOUT_SHIFT_SCORE', 100),
        inpMs: fieldMetric('INTERACTION_TO_NEXT_PAINT'),
      }
    : null

  return {
    measured: true,
    strategy: 'mobile',
    performanceScore: Math.round((data.lighthouseResult?.categories?.performance?.score ?? 0) * 100),
    lab: {
      firstContentfulPaint: metric('first-contentful-paint'),
      largestContentfulPaint: metric('largest-contentful-paint'),
      totalBlockingTime: metric('total-blocking-time'),
      cumulativeLayoutShift: metric('cumulative-layout-shift'),
      speedIndex: metric('speed-index'),
    },
    realUsers,
    biggestSavings,
  }
}

type Rating = 'good' | 'needs_improvement' | 'poor' | null

// Lighthouse metric score: ≥ 0.9 good, ≥ 0.5 needs improvement, below that poor
function labRating(score: number | null | undefined): Rating {
  if (score === null || score === undefined) return null
  return score >= 0.9 ? 'good' : score >= 0.5 ? 'needs_improvement' : 'poor'
}

// Chrome UX Report categories (Core Web Vitals thresholds applied by Google)
function fieldRating(category: string | undefined): Rating {
  if (category === 'FAST') return 'good'
  if (category === 'AVERAGE') return 'needs_improvement'
  if (category === 'SLOW') return 'poor'
  return null
}

// --- inner pages ----------------------------------------------------------------------

async function loadInnerPage(url: string, userAgent: string) {
  const page = extractPage(await fetchHtml(url, { userAgent }))
  return {
    url: page.http.finalUrl,
    status: page.http.status,
    title: page.title,
    metaDescriptionLength: page.metaDescriptionLength,
    h1Count: page.h1Count,
    headings: page.headings.slice(0, 12),
    contacts: page.contacts,
    forms: page.forms,
    wordCount: page.wordCount,
    text: page.text.slice(0, 2_500), // shorter than the homepage: it is a second look
  }
}
