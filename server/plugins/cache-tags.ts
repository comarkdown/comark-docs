import { AsyncLocalStorage } from 'node:async_hooks'
import type { H3Event } from 'h3'
import { addCacheTag } from '@vercel/functions'
import { useServerHooks } from 'nuxt/server'
import { content } from '../content'

/** A request, the `read:after` tags of every read it made, and whether its response serves content. */
const requestReads = new AsyncLocalStorage<{ event: H3Event; tags: Set<string>; content?: boolean }>()

// Tags the responses the push webhook invalidates (see `contentCacheTags`).
export default defineNitroPlugin((nitroApp) => {
  // Previews read through `withRef()` instances, which don't get this hook.
  content.hooks.hook('read:after', ({ tags }) => {
    const reads = requestReads.getStore()
    for (const tag of tags) reads?.tags.add(tag)
  })

  // Wraps the app like Nitro's `asyncContext`, which would scope each local fetch to itself.
  // Pages read through Nuxt Content's API with a local fetch, whose reads belong to the page.
  const handler = nitroApp.h3App.handler
  nitroApp.h3App.handler = (event) =>
    requestReads.getStore()
      ? handler(event)
      : requestReads.run({ event, tags: new Set(), content: servesContent(event) }, async () => {
          try {
            return await handler(event)
          } catch (error) {
            // Vercel caches a 404 too, which a push adding the page must invalidate.
            // h3 renders the error after the handler, outside this context.
            await tag()
            throw error
          }
        })

  // Fires before the render, so the reads are collected until the response.
  useServerHooks().hook('render:route', () => {
    const reads = requestReads.getStore()
    if (reads) reads.content = true
  })

  nitroApp.hooks.hook('beforeResponse', (event) => {
    const reads = requestReads.getStore()
    if (!reads) return
    // Agent discovery serves `/<page>.md` with a local fetch of `/raw/<page>.md`.
    if (servesContent(event)) reads.content = true
    if (event === reads.event) return tag()
  })
})

/** Raw markdown and the global indexes, served outside the Nuxt renderer. */
function servesContent(event: H3Event) {
  const { pathname } = getRequestURL(event)
  return pathname.startsWith('/raw/') || CONTENT_INDEXES.includes(pathname)
}

function tag() {
  const reads = requestReads.getStore()!
  if (!reads.content) return
  const tags = contentCacheTags(getRequestURL(reads.event).pathname, reads.tags)
  return tags.length ? addCacheTag(tags) : undefined
}
