import { defineEventHandler } from 'nuxt/server'

/**
 * The live endpoint, as a pull request previews it: `/pull/:repo/:number` reads the PR's head commit.
 * Follows new pushes within the PR lookup's TTL, so no ISR rule.
 */
export default defineEventHandler(async (event) => {
  const sha = await resolvePullPreviewSha(pullTargetFromEvent(event).number)
  return servePreview(event, sha)
})
