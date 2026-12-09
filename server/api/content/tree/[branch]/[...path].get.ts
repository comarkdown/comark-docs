import { createError, defineEventHandler, getRouterParam, useRuntimeConfig } from 'nuxt/server'

/** Per-branch data endpoint. Resolve sha to share the same cache entry. */
export default defineEventHandler(async (event) => {
  const rawBranch = getRouterParam(event, 'branch')
  const path = getRouterParam(event, 'path')
  if (!rawBranch || !path) {
    throw createError({ status: 400, statusText: 'Missing branch or path' })
  }

  const branch = parsePreviewBranch(decodeURIComponent(rawBranch))
  if (!branch) {
    throw createError({ status: 400, statusText: 'Invalid branch name' })
  }

  // `cacheMisses`: the ref comes from the URL, so a miss must not re-cost a GitHub call each time.
  const sha = await resolveContentSha(branch, useRuntimeConfig().docs.contentDir, { cacheMisses: true })
  return servePreview(event, sha, `/tree/${rawBranch}`)
})
