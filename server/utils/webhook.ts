/** A `.navigation.yml` is a document with a path, but not a page of the site. */
export const isPagePath = (path: string): boolean => !path.split('/').at(-1)!.startsWith('.')

/**
 * Vercel cache tags for a production response at `pathname`, which the push webhook invalidates.
 * - `content` on every response, for navigation changes.
 * - `content:<path>` per page, shared with its `_payload.json`.
 * Pull request previews follow their own ref and `/__nuxt_content/at/<ref>` never changes, so they get none.
 */
export function contentCacheTags(pathname: string): string[] {
  if (/^\/(?:pull|__nuxt_content\/at)\//.test(pathname)) return []
  return ['content', contentTag(pathname)]
}

export function contentTag(pathname: string): string {
  // Percent-encoded like a request URL, which leaves an already-encoded path alone.
  return `content:${new URL(pathname, 'http://localhost').pathname.replace(/\/?_payload\.json$/, '') || '/'}`
}

/** Rebuilt from the whole tree, so any content change invalidates them. */
export const CONTENT_INDEXES = ['/llms.txt', '/llms-full.txt', '/rss.xml', '/sitemap.xml', '/sitemap.md']
