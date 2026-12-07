import { content } from '../../content'

/**
 * The commit SHA production content is served at, or `null` in dev.
 */
export default defineEventHandler(async () => {
  // The commit the pages read, so search loads the same content as the rendered pages.
  return { sha: (await resolveLiveContent(content)).ref ?? null }
})
