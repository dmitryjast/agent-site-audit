import type { LookupAddress } from 'node:dns'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// No network in these tests:
// - DNS is replaced: every host name resolves to the address listed in `dnsTable`.
// - undici's fetch is replaced: URLs listed in `fakePages` answer with a canned response
//   (for example a redirect). Pages are keyed by full URL. Any other URL goes to the REAL undici fetch with the real
//   agent, so the real safeLookup runs — and is expected to refuse before connecting.

const dnsTable: Record<string, string[]> = {}
const fakePages: Record<string, { status: number; location?: string }> = {}

vi.mock('node:dns', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:dns')>()
  const lookup = (
    hostname: string,
    _options: object,
    callback: (error: Error | null, addresses: LookupAddress[]) => void,
  ) => {
    const addresses = dnsTable[hostname]
    if (!addresses) return callback(Object.assign(new Error(`ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }), [])
    callback(
      null,
      addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    )
  }
  return { ...actual, default: { ...actual, lookup }, lookup }
})

vi.mock('undici', async (importOriginal) => {
  const actual = await importOriginal<typeof import('undici')>()
  const fetch = vi.fn(async (input: URL | string, init?: Parameters<typeof actual.fetch>[1]) => {
    const url = new URL(input)
    const page = fakePages[url.href]
    if (page) {
      return new actual.Response(null, {
        status: page.status,
        headers: page.location ? { location: page.location } : {},
      })
    }
    return actual.fetch(url, init)
  })
  return { ...actual, fetch }
})

const { fetch } = await import('undici')
const { BlockedUrlError, assertPublicUrl, isPublicIp, safeFetch } = await import('../safeFetch')

function redirect(from: string, to: string) {
  fakePages[new URL(from).href] = { status: 302, location: to }
}

beforeEach(() => {
  vi.mocked(fetch).mockClear()
})

afterEach(() => {
  for (const key of Object.keys(dnsTable)) delete dnsTable[key]
  for (const key of Object.keys(fakePages)) delete fakePages[key]
})

describe('isPublicIp', () => {
  it.each([
    '127.0.0.1',
    '10.0.0.5',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    'fd00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '64:ff9b::a00:5', // NAT64 wrapping 10.0.0.5
  ])('blocks %s', (address) => {
    expect(isPublicIp(address)).toBe(false)
  })

  it.each(['8.8.8.8', '93.184.215.14', '2606:4700::1111', '::ffff:8.8.8.8'])('allows %s', (address) => {
    expect(isPublicIp(address)).toBe(true)
  })

  it('treats a non-IP string as not public', () => {
    expect(isPublicIp('example.com')).toBe(false)
  })
})

describe('assertPublicUrl', () => {
  it.each([
    ['http://127.0.0.1/', /Address not allowed/],
    ['http://2130706433/', /Address not allowed/], // 127.0.0.1 written as one number
    ['http://0x7f.1/', /Address not allowed/],
    ['http://[::1]/', /Address not allowed/],
    ['http://[::ffff:127.0.0.1]/', /Address not allowed/],
    ['http://169.254.169.254/latest/meta-data/', /Address not allowed/],
    ['http://localhost/', /Not a public host name/],
    ['http://example.com:5432/', /Port not allowed/],
    ['http://user:pass@example.com/', /credentials/],
    ['file:///etc/passwd', /Protocol not allowed/],
    ['ftp://example.com/', /Protocol not allowed/],
    ['not a url', /Invalid URL/],
  ])('rejects %s', (input, message) => {
    expect(() => assertPublicUrl(input)).toThrow(BlockedUrlError)
    expect(() => assertPublicUrl(input)).toThrow(message)
  })

  it.each(['https://example.com/', 'http://example.com:80/', 'https://example.com:443/page?q=1'])(
    'accepts %s',
    (input) => {
      expect(assertPublicUrl(input).href).toBeTruthy()
    },
  )
})

describe('safeFetch redirects (SSRF)', () => {
  it('stops a public page that redirects to 127.0.0.1', async () => {
    redirect('https://public.example/', 'http://127.0.0.1/admin')
    await expect(safeFetch('https://public.example/')).rejects.toThrow(BlockedUrlError)
    expect(fetch).toHaveBeenCalledTimes(1) // the private address was never requested
  })

  it('stops a public page that redirects to the cloud metadata address', async () => {
    redirect('https://public.example/', 'http://169.254.169.254/latest/meta-data/')
    await expect(safeFetch('https://public.example/')).rejects.toThrow(/169\.254\.169\.254/)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('stops a redirect to a domain that resolves to a private address', async () => {
    redirect('https://public.example/', 'http://internal.example/')
    dnsTable['internal.example'] = ['10.0.0.5']
    await expect(safeFetch('https://public.example/')).rejects.toThrow(
      /internal\.example resolves to a non-public address \(10\.0\.0\.5\)/,
    )
    expect(fetch).toHaveBeenCalledTimes(2) // second hop reached DNS and was refused there
  })

  it('stops a redirect chain that turns private on a later hop', async () => {
    redirect('https://public.example/', 'https://second.example/')
    redirect('https://second.example/', 'http://[::1]/')
    await expect(safeFetch('https://public.example/')).rejects.toThrow(BlockedUrlError)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('refuses a host whose DNS answer mixes public and private addresses (rebinding)', async () => {
    dnsTable['mixed.example'] = ['93.184.215.14', '127.0.0.1']
    await expect(safeFetch('http://mixed.example/')).rejects.toThrow(/non-public address \(127\.0\.0\.1\)/)
  })

  it('refuses a domain that resolves to a private address directly', async () => {
    dnsTable['internal.example'] = ['192.168.0.10']
    await expect(safeFetch('http://internal.example/')).rejects.toThrow(BlockedUrlError)
  })

  it('stops after too many redirects', async () => {
    redirect('https://loop.example/', 'https://loop.example/')
    await expect(safeFetch('https://loop.example/', { maxRedirects: 3 })).rejects.toThrow(/Too many redirects/)
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it('follows a relative redirect on a public host', async () => {
    redirect('https://public.example/', '/es/')
    fakePages['https://public.example/es/'] = { status: 200 }
    const result = await safeFetch('https://public.example/')
    expect(result.finalUrl).toBe('https://public.example/es/')
    expect(result.redirected).toBe(true)
    expect(result.response.status).toBe(200)
  })
})
