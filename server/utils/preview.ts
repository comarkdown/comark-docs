import { createRefRegistry } from 'comark-content/server'
import type { RequestEvent } from 'nuxt/server'
import { content } from '../content'

// Preview instances for `/blob/:sha`, `/tree/:branch` and `/pull/:repo/:number`, kept warm across requests on a Fluid instance.
// The 8 most recently used stay, so a long-lived function doesn't keep every previewed commit in memory.
const previews = createRefRegistry(content)

/**
 * {@link authorizePreviewSha}, skipped for the commit production serves.
 * Production search loads that commit's index, so it must not need pull request access on the token.
 */
export async function authorizeCommit(sha: string): Promise<string> {
  return sha === (await content.manifest()).ref ? sha : authorizePreviewSha(sha)
}

/**
 * Serve a preview request through the instance pinned to `sha`, or the live one when it serves `sha`.
 */
export async function servePreview(event: RequestEvent, sha: string, segment: string) {
  const request = event.req
  const url = new URL(request.url)
  // The content handler answers under `/__nuxt_content`.
  url.pathname = url.pathname.replace(`/api/content${segment}`, '/__nuxt_content')
  const rewritten = new Request(url, request)

  const served = (await content.manifest()).ref
  return (served === sha ? content : previews.get(sha)!).handler(rewritten)
}
