import type { AnyComarkContent } from 'comark-content'
import { content } from '../content'

// Preview instances for `/blob/:sha`, `/tree/:branch` and `/pr/:number`.
const previews = new Map<string, AnyComarkContent>()

const MAX_PREVIEW_INSTANCES = 8

function getPreviewContent(sha: string): AnyComarkContent {
  const existing = previews.get(sha)
  if (existing) {
    previews.delete(sha)
    previews.set(sha, existing)
    return existing
  }

  const instance = content.withRef(sha)
  previews.set(sha, instance)

  while (previews.size > MAX_PREVIEW_INSTANCES) {
    const oldest = previews.keys().next()
    if (oldest.done) break
    const evicted = previews.get(oldest.value)
    previews.delete(oldest.value)
    void evicted?.dispose().catch(() => {})
  }

  return instance
}

/**
 * Serve a preview request through the instance pinned to `sha`, or the live one when it serves `sha`.
 */
export async function servePreview(event: Parameters<typeof toWebRequest>[0], sha: string, segment: string) {
  const request = toWebRequest(event)
  const url = new URL(request.url)
  // The content handler answers under `/__nuxt_content`.
  url.pathname = url.pathname.replace(`/api/content${segment}`, '/__nuxt_content')
  const rewritten = new Request(url, request)

  const served = (await content.manifest()).ref
  return (served === sha ? content : getPreviewContent(sha)).handler(rewritten)
}
