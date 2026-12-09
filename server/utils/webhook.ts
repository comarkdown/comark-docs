/**
 * The payload URL a client-side navigation fetches for `path`.
 * Nuxt adds no `_b` build query on a route with a cache rule, and the ISR rules cover every page.
 */
export function payloadUrlForPage(path: string): string {
  return path === '/' ? '/_payload.json' : `${path.replace(/\/$/, '')}/_payload.json`
}

/** A `.navigation.yml` is a document with a path, but not a page of the site. */
export const isPagePath = (path: string): boolean => !path.split('/').at(-1)!.startsWith('.')
