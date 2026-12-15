import { addCacheTag } from '@vercel/functions'
import { useServerHooks } from 'nuxt/server'

// Tags the responses the push webhook invalidates (see `contentCacheTags`).
export default defineNitroPlugin((nitroApp) => {
  const tag = (pathname: string) => {
    const tags = contentCacheTags(pathname)
    return tags.length ? addCacheTag(tags) : undefined
  }

  // On Nitro 2 this gets the original h3 event, so a payload request still ends in `/_payload.json`.
  useServerHooks().hook('render:route', (_, { event }) => tag(getRequestURL(event).pathname))

  // Raw markdown, the global indexes and the content handler's routes (`refresh().urls.purge`) are served outside the Nuxt renderer.
  nitroApp.hooks.hook('request', (event) => {
    const { pathname } = getRequestURL(event)
    if (pathname.startsWith('/raw/') || pathname.startsWith('/__nuxt_content/') || CONTENT_INDEXES.includes(pathname)) return tag(pathname)
  })
})
