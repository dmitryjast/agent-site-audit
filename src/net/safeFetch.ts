import { lookup as dnsLookup, type LookupAddress, type LookupAllOptions } from 'node:dns'
import { BlockList, isIP } from 'node:net'
import { Agent, fetch, type Response } from 'undici'

// SSRF protection for every request whose address comes from outside (a form, a page link).
//
// The risk: the server fetches what a visitor typed. "http://localhost:5432",
// "http://169.254.169.254/latest/meta-data" (cloud credentials) or a public domain that
// resolves to 10.0.0.5 would make our server read its own internal network.
//
// Three layers, because each one alone has a hole:
// 1. assertPublicUrl: scheme, port, credentials, IP written directly in the URL.
// 2. safeLookup: checks the IP the domain resolves to, inside the connection itself —
//    so a DNS answer cannot change between "checked" and "connected" (DNS rebinding).
// 3. Redirects followed by hand: each hop goes through 1 and 2 again
//    (a public page may redirect to http://127.0.0.1/).

export class BlockedUrlError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BlockedUrlError'
  }
}

// Addresses that are not the public internet
const BLOCKED = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata (169.254.169.254)
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, broadcast
] as const) {
  BLOCKED.addSubnet(network, prefix, 'ipv4')
}
for (const [network, prefix] of [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['64:ff9b::', 96], // NAT64: embeds an IPv4 address
  ['2001::', 32], // Teredo: embeds an IPv4 address
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4: embeds an IPv4 address
  ['fc00::', 7], // unique local (private)
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
] as const) {
  BLOCKED.addSubnet(network, prefix, 'ipv6')
}

// NOTE: no '::ffff:0:0/96' rule above. BlockList also matches IPv4 addresses against IPv6
// rules in that mapped form, so such a rule blocks the whole IPv4 internet. Mapped
// addresses are unwrapped to IPv4 instead and checked by the IPv4 rules.
export function isPublicIp(address: string): boolean {
  const family = isIP(address)
  if (family === 0) return false
  if (family === 4) return !BLOCKED.check(address, 'ipv4')
  const mapped = mappedIpv4(address)
  if (mapped) return !BLOCKED.check(mapped, 'ipv4')
  return !BLOCKED.check(address, 'ipv6')
}

// "::ffff:127.0.0.1" or "::ffff:7f00:1" → "127.0.0.1"; null for other IPv6 addresses
function mappedIpv4(address: string): string | null {
  const normalized = new URL(`http://[${address}]/`).hostname.slice(1, -1) // ::ffff:7f00:1
  const match = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(normalized)
  if (!match) return null
  const [high, low] = [parseInt(match[1], 16), parseInt(match[2], 16)]
  return [high >> 8, high & 255, low >> 8, low & 255].join('.')
}

const ALLOWED_PORTS = new Set(['', '80', '443'])

// Layer 1: checks the URL itself. Returns it parsed, throws BlockedUrlError otherwise.
export function assertPublicUrl(input: string | URL): URL {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw new BlockedUrlError('Invalid URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BlockedUrlError(`Protocol not allowed: ${url.protocol}`)
  }
  if (url.username || url.password) throw new BlockedUrlError('URLs with credentials are not allowed')
  if (!ALLOWED_PORTS.has(url.port)) throw new BlockedUrlError(`Port not allowed: ${url.port}`)

  // The URL parser already turned tricks like "2130706433" or "0x7f.1" into 127.0.0.1
  const host = url.hostname.replace(/^\[|\]$/g, '') // IPv6 comes in brackets
  if (isIP(host) && !isPublicIp(host)) throw new BlockedUrlError(`Address not allowed: ${host}`)
  if (isIP(host) === 0 && !host.includes('.')) throw new BlockedUrlError(`Not a public host name: ${host}`)
  return url
}

// Layer 2: a DNS lookup that refuses to return private addresses. Rejects the host if ANY
// of its addresses is private: a mixed answer is a typical rebinding setup.
type LookupCallback = (error: Error | null, address: string | LookupAddress[], family?: number) => void

export function safeLookup(hostname: string, options: object, callback: LookupCallback): void {
  const wantsAll = (options as { all?: boolean }).all === true
  dnsLookup(hostname, { ...(options as LookupAllOptions), all: true }, (error, addresses) => {
    if (error) return callback(error, '')
    const blocked = addresses.find(({ address }) => !isPublicIp(address))
    if (blocked) {
      return callback(new BlockedUrlError(`${hostname} resolves to a non-public address (${blocked.address})`), '')
    }
    if (addresses.length === 0) return callback(new Error(`${hostname} did not resolve`), '')
    if (wantsAll) return callback(null, addresses)
    callback(null, addresses[0].address, addresses[0].family)
  })
}

// One connection pool for all outgoing requests, with the safe lookup built in
const agent = new Agent({ connect: { lookup: safeLookup } })

export type SafeFetchOptions = {
  timeoutMs?: number // for the whole chain of redirects
  headers?: Record<string, string>
  maxRedirects?: number // 0 = return the redirect response itself
}

export type SafeFetchResult = {
  response: Response
  finalUrl: string
  redirected: boolean
}

// Layer 3: GET with redirects followed by hand, each hop checked again.
export async function safeFetch(
  input: string | URL,
  { timeoutMs = 10_000, headers = {}, maxRedirects = 5 }: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const signal = AbortSignal.timeout(timeoutMs)
  let url = assertPublicUrl(input)

  for (let hop = 0; ; hop++) {
    const response = await fetch(url, { dispatcher: agent, redirect: 'manual', signal, headers }).catch(
      (error: Error) => {
        // fetch hides the reason behind "fetch failed": surface a blocked address as such
        throw error.cause instanceof BlockedUrlError ? error.cause : error
      },
    )
    const location = response.headers.get('location')
    const isRedirect = response.status >= 300 && response.status < 400 && location

    if (!isRedirect || maxRedirects === 0) {
      return { response, finalUrl: url.href, redirected: hop > 0 }
    }
    if (hop >= maxRedirects) {
      await response.body?.cancel()
      throw new Error(`Too many redirects (more than ${maxRedirects})`)
    }
    await response.body?.cancel() // free the connection before the next hop
    url = assertPublicUrl(new URL(location, url)) // relative "Location: /es/" works too
  }
}
