import { content } from '../content'

/**
 * A weak ETag on `_payload.json`, so client-side navigation on prod pages (cached via `isr`) can
 * send a conditional request instead of always re-downloading the payload body.
 *
 * Prod only. Previews (`/tree/**`, `/blob/**`, `/pr/**`) render from their own pinned instance.
 *
 * Vercel's edge answers `304` from a stored ISR entry once its response carries an `etag`.
 */
export default defineEventHandler(async (event) => {
  if (import.meta.dev) return

  const { pathname } = getRequestURL(event)
  if (!pathname.endsWith('/_payload.json')) return
  if (/^\/(?:tree|blob|pr)\//.test(pathname)) return

  let sha: string | undefined
  try {
    sha = (await resolveLiveContent(content)).ref
  } catch {
    return
  }

  if (sha) setResponseHeader(event, 'etag', `W/"${sha}"`)
})
