/**
 * The payload URL a client-side navigation fetches for `path`
 */
export function payloadUrlForPage(path: string, buildId?: string): string {
  const base = path === '/' ? '/_payload.json' : `${path.replace(/\/$/, '')}/_payload.json`
  return buildId ? `${base}?_b=${buildId}` : base
}
