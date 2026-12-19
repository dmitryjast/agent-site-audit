import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { loadPage } from '../../src/audit/page/fetchPage'
import { normalizeSiteUrl } from '../../src/audit/page/siteUrl'
import { recordTools, type Fixture } from './fixture'

// Records a fixture from a live site: homepage snapshot + every tool answer.
// No model calls. Usage: npm run eval:record -- <folder/name> <url>  (e.g. public/example https://example.com)
// Only public sites that are fine to keep in the repository (no client sites).
const [name, rawUrl] = process.argv.slice(2)
if (!name || !rawUrl) throw new Error('Usage: npm run eval:record -- <folder/name> <url>  (e.g. public/example https://example.com)')

const userAgent = 'SiteAuditBot/1.0'
const url = normalizeSiteUrl(rawUrl)
const page = await loadPage(url, { userAgent })
const tools = await recordTools(page, { pageSpeedApiKey: process.env.PAGESPEED_API_KEY, userAgent })

const fixture: Fixture = { url, recordedAt: new Date().toISOString(), page, tools }
const file = path.join(import.meta.dirname, `${name}.json`)
await mkdir(path.dirname(file), { recursive: true })
await writeFile(file, `${JSON.stringify(fixture, null, 2)}\n`)

const errors = Object.entries(tools).filter(([, value]) => value && typeof value === 'object' && 'error' in value)
console.log(`Saved ${path.relative(process.cwd(), file)}`)
console.log(`inner pages: ${Object.keys(tools.load_inner_page ?? {}).length}`)
for (const [tool, value] of errors) console.log(`  ${tool}: ${(value as { error: string }).error}`)
