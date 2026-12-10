import { createError, defineEventHandler, getRouterParam } from 'nuxt/server'

/**
 * Per-pull-request data endpoint: `/pr/:number` previews the PR's head commit. Follows new pushes
 * (the number → head SHA pointer lives in the 10-minute ref cache) and enforces the preview
 * authorization: same-repo PRs always, fork PRs only with the `preview:enabled` label.
 */
export default defineEventHandler(async (event) => {
  const rawNumber = getRouterParam(event, 'number')
  const path = getRouterParam(event, 'path')
  if (!rawNumber || !path) {
    throw createError({ status: 400, statusText: 'Missing PR number or path' })
  }

  // Public endpoint: every distinct number costs a GitHub API call and a preview-content instance.
  const number = parsePullNumber(rawNumber)
  if (!number) {
    throw createError({ status: 400, statusText: 'Invalid PR number' })
  }

  const sha = await resolvePullPreviewSha(number)
  return servePreview(event, sha, `/pr/${rawNumber}`)
})
