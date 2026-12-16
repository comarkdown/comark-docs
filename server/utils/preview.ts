import { createRefRegistry } from 'comark-content/server'
import { getRouterParam, type RequestEvent } from 'nuxt/server'
import { content } from '../content'

// `/pull/:repo/:number` preview instances, kept warm across requests on a Fluid instance.
// The 8 most recently used stay, so a long-lived function doesn't keep every previewed commit in memory.
const previews = createRefRegistry(content)

/** The instance pinned to `sha`, or the live one when it serves `sha`. */
export async function contentAt(sha: string) {
  const served = (await content.manifest()).ref
  return served === sha ? content : previews.get(sha)!
}

/**
 * Serve a preview request through the instance pinned to `sha`.
 */
export async function servePreview(event: RequestEvent, sha: string) {
  // The content handler answers under `/__nuxt_content`; `path` is the route's `[...path]`, still percent-encoded.
  const url = new URL(event.req.url)
  url.pathname = `/__nuxt_content/${getRouterParam(event, 'path')}`

  return (await contentAt(sha)).handler(new Request(url, event.req))
}
