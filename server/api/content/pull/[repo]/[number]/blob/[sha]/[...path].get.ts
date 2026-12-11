import { createError, defineEventHandler, getRouterParam } from 'nuxt/server'

/**
 * A pull request preview's search artifacts, at the PR's head commit.
 * Pinned to that commit, so cached forever (`isr: true`).
 */
export default defineEventHandler(async (event) => {
  const { repo, number } = pullTargetFromEvent(event)
  const sha = getRouterParam(event, 'sha')

  // Anything but the PR's current commit would be cached forever under a stale URL.
  if (sha !== (await resolvePullPreviewSha(number))) {
    throw createError({ status: 404, statusText: 'Stale content commit' })
  }

  return servePreview(event, sha, `/pull/${repo}/${number}/blob/${sha}`)
})
