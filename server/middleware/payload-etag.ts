import { content } from '../content'
import { defineEventHandler, getRequestURL, useRuntimeConfig } from 'nuxt/server'

/**
 * A weak ETag on `_payload.json`, so client-side navigation on prod pages (cached via `isr`) can
 * send a conditional request instead of always re-downloading the payload body.
 *
 * Prod only. Previews (`/tree/**`, `/blob/**`, `/pull/**`) render from their own pinned instance.
 *
 * Vercel's edge answers `304` from a stored ISR entry once its response carries an `etag`.
 * The build ID is in the tag because the payload URL has none, and a code-only deploy can change the payload.
 */
export default defineEventHandler(async (event) => {
  if (import.meta.dev) return

  const { pathname } = getRequestURL(event)
  if (!pathname.endsWith('/_payload.json')) return
  if (/^\/(?:tree|blob|pull)\//.test(pathname)) return

  let sha: string | undefined
  try {
    sha = (await content.manifest()).ref
  } catch {
    return
  }

  if (sha) event.res.headers.set('etag', `W/"${useRuntimeConfig().app.buildId}-${sha}"`)
})
