/** Vercel's limit of cache tags per response. */
const MAX_CACHE_TAGS = 128

/**
 * Vercel cache tags for a production response at `pathname`, from the `read:after` tags of the reads that built it.
 * The push webhook invalidates `refreshTags()` of the change, which names them.
 * - The indexes also get `content:query`, which any change invalidates: RSS dates and `llms-full.txt` follow every page.
 * - A response past Vercel's limit, such as `llms-full.txt` on a large site, falls back to `content` and `content:query`.
 * - Previews follow their own ref, so they get none.
 */
export function contentCacheTags(pathname: string, readTags: Iterable<string>): string[] {
  if (/^\/(?:tree|blob|pr)\//.test(pathname)) return []
  const tags = new Set(readTags)
  if (CONTENT_INDEXES.includes(pathname)) tags.add('content:query')
  return tags.size > MAX_CACHE_TAGS ? ['content', 'content:query'] : [...tags]
}

/** Rebuilt from the whole tree. */
export const CONTENT_INDEXES = ['/llms.txt', '/llms-full.txt', '/rss.xml', '/sitemap.xml', '/sitemap.md']
