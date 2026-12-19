import { describe, expect, it } from 'vitest'
import { normalizeSiteUrl } from '../siteUrl'

describe('normalizeSiteUrl', () => {
  it.each([
    ['google.com', 'https://google.com'],
    ['  example.com/page  ', 'https://example.com/page'],
    ['www.example.es', 'https://www.example.es'],
  ])('adds https:// to a bare domain: %s', (input, expected) => {
    expect(normalizeSiteUrl(input)).toBe(expected)
  })

  it.each(['https://example.com', 'http://example.com', 'HTTPS://EXAMPLE.COM'])('keeps an existing scheme: %s', (input) => {
    expect(normalizeSiteUrl(input)).toBe(input)
  })

  it('leaves a non-web scheme for assertPublicUrl to reject', () => {
    expect(normalizeSiteUrl('ftp://example.com')).toBe('ftp://example.com')
  })
})
