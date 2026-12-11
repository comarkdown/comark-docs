import { defineEventHandler } from 'nuxt/server'

/**
 * The commit a pull request preview reads, which its search artifacts are pinned to.
 */
export default defineEventHandler(async (event) => {
  return { sha: await resolvePullPreviewSha(pullTargetFromEvent(event).number) }
})
