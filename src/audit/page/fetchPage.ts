import * as cheerio from 'cheerio'
import type { Response } from 'undici'
import { safeFetch } from '../../net/safeFetch'

type CheerioRoot = ReturnType<typeof cheerio.load>

// What the model gets instead of raw HTML: the facts an audit needs, a few KB at most.
// HTML is parsed with cheerio (server-side jQuery-like selectors), so the model never
// pays tokens for scripts, styles, SVG or duplicated menus.
export type PageSnapshot = {
  http: {
    requestedUrl: string
    finalUrl: string // after redirects
    status: number
    redirected: boolean
    https: boolean
    htmlKB: number
  }
  lang: string | null
  title: string | null
  titleLength: number // counted by code: models count characters badly
  metaDescription: string | null
  metaDescriptionLength: number
  canonical: string | null
  viewport: string | null // missing viewport = page is not mobile-ready
  robotsMeta: string | null
  hreflang: { lang: string; href: string }[] // language versions of the page
  og: { title: string | null; image: string | null }
  structuredDataTypes: string[] // JSON-LD @type values: Organization, LocalBusiness, FAQPage…
  tech: string[] // CMS / framework hints: WordPress, Wix, Next.js…
  h1Count: number
  headings: { level: number; text: string }[] // h1–h3, duplicates removed
  links: { internal: number; external: number; internalSample: string[] }
  contacts: { phone: boolean; email: boolean; whatsapp: boolean }
  forms: number // forms other than search
  legal: { privacy: boolean; cookies: boolean; terms: boolean } // links found on the page
  // Cookie consent as seen in the raw HTML. tool null = not found in the HTML, which does not
  // prove there is none: consent tools are often loaded later through Google Tag Manager.
  consent: { tool: string | null; trackers: string[] }
  images: { total: number; missingAlt: number }
  assets: { scripts: number; stylesheets: number }
  wordCount: number // whole visible text, before trimming
  text: string // start of the main visible text, one block per line
}

type FetchOptions = { timeoutMs?: number; maxBytes?: number; userAgent?: string }

export type FetchedHtml = {
  html: string
  requestedUrl: string
  finalUrl: string
  status: number
  redirected: boolean
}

const MAX_TEXT_CHARS = 6_000 // ≈ 1,500 tokens
const MAX_HEADINGS = 40
const MAX_LINK_SAMPLE = 20
const MAX_HREFLANG = 10
const MAX_STRUCTURED_TYPES = 15

// Fetch + extract in one call: what the audit actually uses.
export async function loadPage(url: string, options?: FetchOptions): Promise<PageSnapshot> {
  return extractPage(await fetchHtml(url, options))
}

// Downloads a page as HTML. Network only — no parsing here. Goes through safeFetch:
// private addresses, odd ports and redirects into the internal network are refused.
export async function fetchHtml(
  url: string,
  { timeoutMs = 10_000, maxBytes = 3_000_000, userAgent = 'SiteAuditBot/0.1' }: FetchOptions = {},
): Promise<FetchedHtml> {
  const { response, finalUrl, redirected } = await safeFetch(url, {
    timeoutMs, // give up on slow sites
    headers: { 'user-agent': userAgent, accept: 'text/html' },
  })

  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('text/html')) {
    throw new Error(`Not an HTML page (${contentType || 'unknown content type'})`)
  }

  return {
    html: await readLimited(response, maxBytes),
    requestedUrl: url,
    finalUrl,
    status: response.status,
    redirected,
  }
}

// Reads the body chunk by chunk and stops past maxBytes, so a huge page can't eat memory.
export async function readLimited(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ''

  const decoder = new TextDecoder()
  let received = 0
  let html = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    received += value.byteLength
    html += decoder.decode(value, { stream: true })
    if (received > maxBytes) {
      await reader.cancel()
      break
    }
  }
  return html + decoder.decode()
}

// Turns fetched HTML into a compact snapshot. Pure function: no network, easy to test
// on saved HTML files.
export function extractPage(page: FetchedHtml): PageSnapshot {
  const { html, finalUrl } = page
  const $ = cheerio.load(html)

  const metaName = (name: string) => $(`meta[name="${name}"]`).attr('content')?.trim() || null
  const metaProperty = (property: string) =>
    $(`meta[property="${property}"]`).attr('content')?.trim() || null

  // Everything that reads <script> tags must run before the text cleanup removes them
  const structuredDataTypes = readStructuredDataTypes($)
  const assets = {
    scripts: $('script[src]').length,
    stylesheets: $('link[rel="stylesheet"]').length,
  }

  const title = clean($('title').first().text()) || null
  const metaDescription = metaName('description')

  const snapshot: Omit<PageSnapshot, 'wordCount' | 'text'> = {
    http: {
      requestedUrl: page.requestedUrl,
      finalUrl,
      status: page.status,
      redirected: page.redirected,
      https: finalUrl.startsWith('https://'),
      htmlKB: Math.round(Buffer.byteLength(html) / 1024),
    },
    lang: $('html').attr('lang')?.trim() || null,
    title,
    titleLength: title?.length ?? 0,
    metaDescription,
    metaDescriptionLength: metaDescription?.length ?? 0,
    canonical: $('link[rel="canonical"]').attr('href')?.trim() || null,
    viewport: metaName('viewport'),
    robotsMeta: metaName('robots'),
    hreflang: $('link[rel="alternate"][hreflang]')
      .map((_, el) => ({ lang: $(el).attr('hreflang') ?? '', href: $(el).attr('href') ?? '' }))
      .get()
      .slice(0, MAX_HREFLANG),
    og: { title: metaProperty('og:title'), image: metaProperty('og:image') },
    structuredDataTypes,
    tech: detectTech($, html),
    consent: detectConsent($, html), // before readMainText, which removes cookie banners
    // Only headings with text: an empty <h1>&nbsp;</h1> is the same as no H1 for SEO
    h1Count: $('h1').filter((_, el) => clean($(el).text()) !== '').length,
    headings: readHeadings($),
    links: readLinks($, finalUrl),
    contacts: {
      phone: $('a[href^="tel:"]').length > 0,
      // Cloudflare hides emails behind /cdn-cgi/l/email-protection
      email: $('a[href^="mailto:"], a[href*="/cdn-cgi/l/email-protection"], [data-cfemail]').length > 0,
      whatsapp: $('a[href*="wa.me/"], a[href*="api.whatsapp.com"], a[href^="whatsapp:"]').length > 0,
    },
    forms: $('form').filter((_, el) => $(el).find('input[type="search"]').length === 0).length,
    legal: readLegalLinks($),
    images: {
      total: $('img').length,
      missingAlt: $('img').filter((_, el) => !$(el).attr('alt')?.trim()).length,
    },
    assets,
  }

  const fullText = readMainText($)
  return {
    ...snapshot,
    wordCount: fullText.split(/\s+/).filter(Boolean).length,
    text: fullText.slice(0, MAX_TEXT_CHARS),
  }
}

// h1–h3 in page order. Responsive layouts often render the same heading twice
// (desktop + mobile), so exact duplicates are dropped.
function readHeadings($: CheerioRoot) {
  const seen = new Set<string>()
  const headings: { level: number; text: string }[] = []

  $('h1, h2, h3').each((_, el) => {
    const text = clean(spacedText($, el))
    const key = `${el.tagName}:${text}`
    if (!text || seen.has(key)) return
    seen.add(key)
    headings.push({ level: Number(el.tagName[1]), text })
  })
  return headings.slice(0, MAX_HEADINGS)
}

// Counts links. The sample keeps real pages only: no query strings (search results,
// filters), anchors or files — later steps use it to pick inner pages to check.
function readLinks($: CheerioRoot, pageUrl: string) {
  const origin = new URL(pageUrl).origin
  let internal = 0
  let external = 0
  const pages = new Set<string>()

  $('a[href]').each((_, el) => {
    let target: URL
    try {
      target = new URL($(el).attr('href') ?? '', pageUrl)
    } catch {
      return // broken href
    }
    if (!target.protocol.startsWith('http')) return // mailto:, tel:, javascript:

    if (target.origin !== origin) {
      external++
      return
    }
    internal++
    if (target.search || /\.(pdf|jpe?g|png|webp|gif|svg|zip|docx?)$/i.test(target.pathname)) return
    target.hash = ''
    pages.add(target.href)
  })

  return { internal, external, internalSample: [...pages].slice(0, MAX_LINK_SAMPLE) }
}

// Looks for privacy / cookies / terms links by URL and link text (EN, ES, UK, RU).
function readLegalLinks($: CheerioRoot) {
  const legal = { privacy: false, cookies: false, terms: false }

  $('a[href]').each((_, el) => {
    const haystack = `${$(el).attr('href')} ${$(el).text()}`.toLowerCase()
    if (/privacy|privacidad|конфіденц|конфиденц/.test(haystack)) legal.privacy = true
    if (/cookie/.test(haystack)) legal.cookies = true
    if (/terms|aviso[-\s]?legal|legal[-\s]?notice|condiciones|términos|terminos|impressum|умови/.test(haystack)) {
      legal.terms = true
    }
  })
  return legal
}

// Collects @type values from every JSON-LD block, including nested @graph items.
function readStructuredDataTypes($: CheerioRoot): string[] {
  const types = new Set<string>()

  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!node || typeof node !== 'object') return
    const record = node as Record<string, unknown>
    const type = record['@type']
    if (typeof type === 'string') types.add(type)
    if (Array.isArray(type)) type.forEach((item) => typeof item === 'string' && types.add(item))
    if (record['@graph']) walk(record['@graph'])
  }

  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      walk(JSON.parse($(el).text()))
    } catch {
      types.add('(invalid JSON-LD)') // broken markup is a finding too
    }
  })
  return [...types].slice(0, MAX_STRUCTURED_TYPES)
}

// Rough CMS / framework detection from the generator tag and well-known asset paths.
function detectTech($: CheerioRoot, html: string): string[] {
  const tech = new Set<string>()
  const generator = $('meta[name="generator"]').attr('content')?.trim()
  if (generator) tech.add(generator)

  const markers: [RegExp, string][] = [
    [/\/wp-content\/|\/wp-includes\//, 'WordPress'],
    [/static\.wixstatic\.com|wix\.com/, 'Wix'],
    [/cdn\.shopify\.com/, 'Shopify'],
    [/squarespace\.com/, 'Squarespace'],
    [/webflow\.com|data-wf-page/, 'Webflow'],
    [/\/_next\/static\//, 'Next.js'],
    [/elementor/, 'Elementor'],
  ]
  for (const [pattern, name] of markers) {
    // Skip when the generator tag already named it ("WordPress 7.2")
    if (pattern.test(html) && !generator?.includes(name)) tech.add(name)
  }
  return [...tech]
}

// Known consent management tools, by their script URLs, ids or class names
const CONSENT_TOOLS: [RegExp, string][] = [
  [/cookiebot|CybotCookiebot/i, 'Cookiebot'],
  [/cookieyes|cky-consent/i, 'CookieYes'],
  [/complianz|cmplz-/i, 'Complianz'],
  [/onetrust|optanon/i, 'OneTrust'],
  [/iubenda/i, 'Iubenda'],
  [/borlabs-cookie|BorlabsCookie/i, 'Borlabs Cookie'],
  [/cookie-law-info|cli-bar|cookielawinfo/i, 'CookieLawInfo'],
  [/usercentrics/i, 'Usercentrics'],
  [/didomi/i, 'Didomi'],
  [/termly/i, 'Termly'],
  [/osano/i, 'Osano'],
  [/klaro/i, 'Klaro'],
  [/moove_gdpr|gdpr-cookie-compliance/i, 'GDPR Cookie Compliance'],
  [/cookie-notice|cn-notice-container/i, 'Cookie Notice'],
]

// Scripts that set tracking cookies and need consent under GDPR
const TRACKERS: [RegExp, string][] = [
  [/googletagmanager\.com\/gtm\.js|GTM-[A-Z0-9]{4,}/, 'Google Tag Manager'],
  [/googletagmanager\.com\/gtag\/js|google-analytics\.com|\bG-[A-Z0-9]{6,}\b/, 'Google Analytics'],
  [/connect\.facebook\.net|fbevents\.js|fbq\(/, 'Meta Pixel'],
  [/static\.hotjar\.com|hotjar/i, 'Hotjar'],
  [/clarity\.ms/, 'Microsoft Clarity'],
  [/snap\.licdn\.com|linkedin\.com\/insight/, 'LinkedIn Insight'],
  [/analytics\.tiktok\.com/, 'TikTok Pixel'],
  [/googleadservices\.com|googlesyndication\.com/, 'Google Ads'],
  [/mc\.yandex\.ru/, 'Yandex Metrica'],
]

function detectConsent($: CheerioRoot, html: string): PageSnapshot['consent'] {
  let tool = CONSENT_TOOLS.find(([pattern]) => pattern.test(html))?.[1] ?? null

  // A home-made banner: an element named cookie/consent that has a button or link inside
  if (!tool) {
    const banner = $('[id*="cookie" i], [class*="cookie" i], [id*="consent" i], [class*="consent" i]')
      .not('html, body, main')
      .filter((_, el) => $(el).find('button, a, [role="button"]').length > 0)
    if (banner.length > 0) tool = 'custom banner'
  }

  return { tool, trackers: TRACKERS.filter(([pattern]) => pattern.test(html)).map(([, name]) => name) }
}

// Visible text of the main content: one block per line, menus, footers, dialogs and
// cookie banners removed, repeated lines (desktop + mobile copies) dropped.
// Mutates the document, so it must run last.
function readMainText($: CheerioRoot): string {
  $('script, style, noscript, svg, template, iframe').remove()
  $('nav, [role="navigation"], footer, aside, dialog, [role="dialog"], [aria-modal="true"]').remove()

  // Cookie / consent banners. Never remove the page roots, whatever their class says.
  $('[id*="cookie"], [class*="cookie"], [id*="consent"], [class*="consent"], [id*="gdpr"], [class*="gdpr"]')
    .not('html, body, main')
    .remove()

  // Without separators cheerio glues neighbouring blocks: "ExploreLiving hereGolf"
  $('br').replaceWith('\n')
  $(BLOCK_TAGS).each((_, el) => {
    $(el).prepend('\n').append('\n')
  })
  $('a, button, label, td, th').each((_, el) => {
    $(el).prepend(' ').append(' ')
  })

  // Prefer <main> when the site marks it up and it holds real content
  const main = $('main').first()
  const root = main.length && clean(main.text()).length > 200 ? main : $('body')

  const seen = new Set<string>()
  return root
    .text()
    .split('\n')
    .map(clean)
    .filter((line) => {
      if (!line || seen.has(line)) return false
      seen.add(line)
      return true
    })
    .join('\n')
}

// The text of one element with line breaks and inner blocks kept as spaces. A heading set in
// lines ("rebuilt as<br>systems") must not read as "rebuilt assystems": the model reported
// such a glued heading as a spelling error on the page. Works on a copy: runs before cleanup.
function spacedText($: CheerioRoot, el: Parameters<CheerioRoot>[0]): string {
  const copy = $(el).clone()
  copy.find('br').replaceWith(' ')
  copy.find(BLOCK_TAGS).each((_, child) => {
    $(child).prepend(' ').append(' ')
  })
  return copy.text()
}

const BLOCK_TAGS =
  'p, div, section, article, header, li, ul, ol, h1, h2, h3, h4, h5, h6, blockquote, figure, figcaption, table, tr, dl, dt, dd'

const clean = (value: string) => value.replace(/\s+/g, ' ').trim()
