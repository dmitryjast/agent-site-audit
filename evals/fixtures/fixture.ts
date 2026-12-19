import type { PageSnapshot } from '../../src/audit/page/fetchPage'
import type { AuditTools } from '../../src/audit/runAudit'
import { createAuditTools } from '../../src/audit/tools/tools'

// A fixture is everything the model can see during one audit, frozen in a JSON file:
// the homepage snapshot and the answer of every tool for every input it accepts.
// Replaying it gives every eval run the same data, so a changed score means the model
// (or the prompt) changed, not the website or PageSpeed's mood that day.

export type Fixture = {
  url: string
  recordedAt: string
  page: PageSnapshot
  tools: {
    check_robots?: unknown
    check_sitemap?: unknown
    check_https?: unknown
    check_speed?: unknown
    load_inner_page?: Record<string, unknown> // by page URL
  }
}

type AnyTool = { execute?: (input: unknown, options: unknown) => unknown }

const CALL_OPTIONS = { toolCallId: 'fixture', messages: [], context: {} }

// Runs every check once against the live site. No model calls: free except PageSpeed quota.
export async function recordTools(
  page: PageSnapshot,
  options: { pageSpeedApiKey?: string; userAgent?: string },
): Promise<Fixture['tools']> {
  const tools = createAuditTools({ page, ...options }) as Record<string, AnyTool>
  const run = (name: string, input: unknown = {}) => tools[name]?.execute?.(input, CALL_OPTIONS)

  const [check_robots, check_sitemap, check_https, check_speed] = await Promise.all(
    ['check_robots', 'check_sitemap', 'check_https', 'check_speed'].map((name) => run(name)),
  )

  // Every inner page the model may pick (the tool's enum)
  const load_inner_page: Record<string, unknown> = {}
  const innerTool = tools.load_inner_page as { inputSchema?: { shape?: { url?: { options?: string[] } } } }
  for (const url of innerTool?.inputSchema?.shape?.url?.options ?? []) {
    load_inner_page[url] = await run('load_inner_page', { url })
  }

  return { check_robots, check_sitemap, check_https, check_speed, load_inner_page }
}

// The real tools (same names, descriptions and input schemas the model sees in
// production) with execute() answering from the fixture instead of the network.
export function replayTools(fixture: Fixture): AuditTools {
  const tools = createAuditTools({ page: fixture.page }) as Record<string, AnyTool>
  const recorded = fixture.tools as Record<string, unknown>

  for (const [name, tool] of Object.entries(tools)) {
    tool.execute = async (input) => {
      if (name === 'load_inner_page') {
        const url = (input as { url: string }).url
        return fixture.tools.load_inner_page?.[url] ?? { error: `Not recorded: ${url}` }
      }
      return recorded[name] ?? { error: 'Not recorded' }
    }
  }
  return tools as AuditTools
}
