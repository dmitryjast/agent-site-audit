// People type "example.com" or "www.example.com/page" into the form, without a scheme.
// Such input gets https:// so it parses as a URL. Anything that already has a scheme is
// left as is: safeFetch decides whether it is allowed (ftp:, file: etc. are not).
export function normalizeSiteUrl(input: string): string {
  const url = input.trim()
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`
}
