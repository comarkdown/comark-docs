import { createError, defineEventHandler, getRouterParam } from 'nuxt/server'

/**
 * The commit `/api/content/blob/:sha`'s search artifacts actually come from — the full 40-char SHA,
 * normalizing a short one. 404s a SHA `authorizePreviewSha` denies, so the client can hide search
 * instead of erroring on an unfetchable artifact.
 */
export default defineEventHandler(async (event) => {
  const rawSha = getRouterParam(event, 'sha')
  if (!rawSha) {
    throw createError({ status: 400, statusText: 'Missing sha' })
  }

  const sha = parseCommitSha(rawSha)
  if (!sha) {
    throw createError({ status: 400, statusText: 'Invalid commit SHA' })
  }

  return { sha: await authorizeCommit(sha) }
})
