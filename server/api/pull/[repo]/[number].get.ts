import { defineEventHandler } from 'nuxt/server'
import type { PullPreviewSummary } from '../../../../shared/types/pull'

/**
 * What a `/pull/:repo/:number` preview's banner shows: the PR's title, link and the pages it changes.
 * Same authorization as the preview itself, and read at the commit the preview serves.
 */
export default defineEventHandler(async (event): Promise<PullPreviewSummary> => {
  const { number } = pullTargetFromEvent(event)
  const sha = await resolvePullPreviewSha(number)
  const pull = await fetchPullChanges(number, sha)

  const items = async (ref: string) => Object.values((await (await contentAt(ref)).manifest()).items)
  // Removed pages only exist where the PR started from.
  const [before, after] = await Promise.all([
    pull.files.some((file) => file.removed) ? items(pull.base) : [],
    items(sha),
  ])

  return {
    repo: githubRepo(),
    number,
    title: pull.title,
    url: pull.url,
    pages: changedPages(pull.files, before, after),
  }
})
