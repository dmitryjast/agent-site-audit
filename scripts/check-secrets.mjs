// Fails when a file that git would commit looks like it holds a secret: an API key, a token,
// a private key, a filled-in .env. Runs in `npm run check` (before every commit) and in CI.
// Checks every file git tracks or would add (git-ignored files such as .env are skipped:
// they never reach the repository).

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const PATTERNS = [
  ['Anthropic API key', /sk-ant-[A-Za-z0-9_-]{20,}/],
  ['OpenAI API key', /sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/],
  ['Telegram bot token', /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/],
  ['GitHub token', /\b(?:ghp|gho|ghs|ghu)_[A-Za-z0-9]{36}\b|github_pat_[A-Za-z0-9_]{40,}/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  // Placeholders such as USER:PASSWORD@, :***@, :<password>@ or :${DB_PASS}@ are fine
  ['database URL with a password', /postgres(?:ql)?:\/\/[^:\s/]+:(?!(?:PASSWORD|PASS|password|\*+|<[^>@]*>|\$\{?[A-Z_]+\}?)@)[^@\s]+@/],
  // Placeholders such as YOUR_SECRET_HERE, CHANGE_ME, <token> or sk-ant-... are fine
  ['filled-in secret in an env file', /^[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)=(?!(?:YOUR_[A-Z_]*|CHANGE_?ME|<[^>]*>|\.{3}|x+|sk-ant-\.{3})\s*$)\S+/m],
]

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
  .toString()
  .split('\0')
  .filter(Boolean)

const problems = []
for (const file of files) {
  if (/(^|\/)\.env($|\.)/.test(file) && !file.endsWith('.env.example')) {
    problems.push(`${file}: an env file would be committed`)
    continue
  }
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    continue // deleted in the working tree
  }
  if (text.includes('\0')) continue // binary
  for (const [name, pattern] of PATTERNS) {
    // The env rule is for env files only: code legitimately mentions KEY= in comments
    if (name.startsWith('filled-in') && !/\.env|\.sh$/.test(file)) continue
    if (pattern.test(text)) problems.push(`${file}: ${name}?`)
  }
}

if (problems.length) {
  console.error(`Possible secrets, nothing may be committed until they are removed:\n  ${problems.join('\n  ')}`)
  process.exit(1)
}
console.log(`No secrets found in ${files.length} files`)
