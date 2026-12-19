import { describe, expect, it } from 'vitest'
import { extractPage } from '../fetchPage'

const page = (body: string) =>
  extractPage({
    html: `<!doctype html><html lang="en"><head><title>T</title></head><body>${body}</body></html>`,
    requestedUrl: 'https://site.example',
    finalUrl: 'https://site.example/',
    status: 200,
    redirected: false,
  })

describe('extractPage headings', () => {
  it('keeps the words of a heading set in lines apart (no false "typo" for the model)', () => {
    const { headings, h1Count } = page(
      '<h1>Manual work,<br>rebuilt as<br/>systems.</h1><h2><span style="display:block">Six</span><div>modules</div></h2>',
    )
    expect(h1Count).toBe(1)
    expect(headings).toEqual([
      { level: 1, text: 'Manual work, rebuilt as systems.' },
      { level: 2, text: 'Six modules' },
    ])
  })

  it('does not split a word styled in parts', () => {
    expect(page('<h1>Ex<span>ample</span> <b>Co</b>.</h1>').headings[0].text).toBe('Example Co.')
  })
})
