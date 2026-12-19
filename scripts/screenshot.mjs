// Takes a README screenshot from a static HTML page in docs/ with the Chrome installed on this
// machine (headless, no extra dependencies):
//
//   npm run screenshot -- docs/<name>.html [width] [height] [scale]     → docs/<name>.png
//
// scale: 2 by default (sharp text); 1.5 for a long page that would be too heavy at 2.
//
// The page is committed next to the picture, so it can be re-shot when the widget or the
// answers change. Rules for what goes on it: STRUCTURE.md, "Screenshots".

import { execFileSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const [page, width = '1200', height = '1030', scale = '2'] = process.argv.slice(2)
if (!page?.endsWith('.html') || !existsSync(page)) {
  console.error('Usage: npm run screenshot -- docs/<name>.html [width] [height] [scale]')
  process.exit(1)
}

const CHROME = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].find((candidate) => candidate && existsSync(candidate))
if (!CHROME) {
  console.error('Chrome not found: set CHROME_PATH')
  process.exit(1)
}

const output = page.replace(/\.html$/, '.png')
execFileSync(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    `--force-device-scale-factor=${scale}`, // 2: sharp on retina screens and on GitHub
    `--window-size=${width},${height}`,
    `--screenshot=${path.resolve(output)}`,
    pathToFileURL(path.resolve(page)).href,
  ],
  { stdio: 'ignore' },
)

const kb = Math.round(statSync(output).size / 1024)
console.log(`${output}: ${width}×${height} at ${scale}x, ${kb} KB`)
if (kb > 600) console.warn('Over 600 KB: try scale 1.5, a smaller page, or crop it')
