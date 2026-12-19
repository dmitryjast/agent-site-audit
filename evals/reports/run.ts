import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { analyzeSite } from '../../src/audit/runAudit'
import type { AuditReport } from '../../src/audit/analysis/schema'
import { DEFAULT_MODEL, estimateCostUsd, findModel } from '../../src/providers/pricing'
import { CASES, type EvalCase } from './cases'
import { replayTools } from '../fixtures/fixture'
import { grade, type CheckResult } from './graders'

// Runs the audit model on every case several times and prints how often each check passes.
// Costs money (real model calls). Manual only, never part of `npm test`.
//
//   npm run eval:reports              all cases, 3 runs each
//   npm run eval:reports -- --runs 5 --case noindex
//   npm run eval:reports -- --reasoning low   compare a setting against the saved results
//
// Results are saved to evals/results/ (not committed) for comparing runs.

const { values: args } = parseArgs({
  options: {
    runs: { type: 'string', default: '3' },
    case: { type: 'string', multiple: true },
    model: { type: 'string', default: DEFAULT_MODEL },
    reasoning: { type: 'string', default: 'medium' },
    concurrency: { type: 'string', default: '3' },
  },
})

const MAX_SPEND_USD = 1 // safety stop for one eval run
const runs = Number(args.runs)
const reasoning = (['low', 'medium', 'high'] as const).find((level) => level === args.reasoning)
if (!reasoning) throw new Error('--reasoning must be low, medium or high')
const modelInfo = findModel(args.model)
const apiKey = process.env.ANTHROPIC_API_KEY
if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set (put it in .env, see .env.example)')

const cases = args.case ? CASES.filter((item) => args.case!.includes(item.name)) : CASES
if (cases.length === 0) throw new Error(`No such case. Cases: ${CASES.map((item) => item.name).join(', ')}`)

type RunResult = {
  case: string
  run: number
  checks: CheckResult[]
  costUsd: number
  seconds: number
  tools: string[]
  report: AuditReport // the raw answer, to read why a check failed
}
type Job = { evalCase: EvalCase; run: number }

const jobs: Job[] = cases.flatMap((evalCase) => Array.from({ length: runs }, (_, run) => ({ evalCase, run: run + 1 })))
console.log(`${cases.length} cases × ${runs} runs = ${jobs.length} audits, ${modelInfo.id}, reasoning ${reasoning}\n`)

let spent = 0
const results: RunResult[] = []
const failures: string[] = []

async function runOne({ evalCase, run }: Job): Promise<void> {
  if (spent >= MAX_SPEND_USD) return
  try {
    const result = await analyzeSite(
      { page: evalCase.fixture.page, tools: replayTools(evalCase.fixture), locale: evalCase.locale },
      { provider: modelInfo.provider, model: modelInfo.id, apiKey: apiKey!, reasoning },
    )
    const costUsd = estimateCostUsd(result.usage, modelInfo.id)
    spent += costUsd
    const checks = grade(evalCase, result.rawReport, { page: evalCase.fixture.page, tools: evalCase.fixture.tools })
    results.push({
      case: evalCase.name,
      run,
      checks,
      costUsd,
      seconds: result.durationMs / 1000,
      tools: result.toolCalls.map((call) => call.tool),
      report: result.rawReport,
    })
    const failed = checks.filter((check) => !check.pass)
    process.stdout.write(failed.length ? '✗' : '✓')
    for (const check of failed) failures.push(`${evalCase.name} #${run} — ${check.name}: ${check.detail ?? ''}`)
  } catch (error) {
    process.stdout.write('!')
    failures.push(`${evalCase.name} #${run} — ERROR: ${error instanceof Error ? error.message : error}`)
  }
}

// A small pool: a few audits at a time, not all at once (rate limits)
const queue = [...jobs]
await Promise.all(
  Array.from({ length: Number(args.concurrency) }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) await runOne(job)
  }),
)
console.log('\n')

// Pass rate per check, per case
let passed = 0
let total = 0
for (const evalCase of cases) {
  const caseRuns = results.filter((result) => result.case === evalCase.name)
  if (caseRuns.length === 0) continue
  console.log(`${evalCase.name} — ${evalCase.about}`)
  for (const name of caseRuns[0].checks.map((check) => check.name)) {
    const ok = caseRuns.filter((result) => result.checks.find((check) => check.name === name)?.pass).length
    passed += ok
    total += caseRuns.length
    console.log(`  ${ok === caseRuns.length ? '✓' : '✗'} ${ok}/${caseRuns.length}  ${name}`)
  }
}

if (failures.length) {
  console.log('\nFailures:')
  for (const failure of failures) console.log(`  ${failure}`)
}

const seconds = results.map((result) => result.seconds)
console.log(
  `\nScore: ${passed}/${total} checks (${((passed / Math.max(total, 1)) * 100).toFixed(1)}%)` +
    `  ·  cost $${spent.toFixed(4)}  ·  avg ${(seconds.reduce((a, b) => a + b, 0) / Math.max(seconds.length, 1)).toFixed(1)} s per audit`,
)
if (spent >= MAX_SPEND_USD) console.log(`Stopped early: the $${MAX_SPEND_USD} limit for one eval run was reached`)

const file = path.join(import.meta.dirname, '..', 'results', `${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
await mkdir(path.dirname(file), { recursive: true })
await writeFile(
  file,
  JSON.stringify({ model: modelInfo.id, reasoning, runs, score: { passed, total }, spentUsd: spent, results }, null, 2),
)
console.log(`Saved ${path.relative(process.cwd(), file)}`)
