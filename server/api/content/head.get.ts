import { content } from '../../content'
import { defineEventHandler } from 'nuxt/server'

/**
 * The commit SHA production content is served at, or `null` in dev.
 */
export default defineEventHandler(async () => {
  // The commit the pages read, so search loads the same content as the rendered pages.
  return { sha: (await content.manifest()).ref ?? null }
})
