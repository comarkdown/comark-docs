import type { RouterConfig } from '@nuxt/schema'

/**
 * Register the pull request preview routes (`/pull/:repo/:number` and its `/:slug(.+)` docs
 * variants) as real routes reusing the landing and docs page components. They can't be `alias` entries: an alias
 * may not introduce params (`:repo`, `:number`) the canonical record lacks — Vue Router warns R0102, accurately.
 *
 * Deliberate divergence from comark-content: added there in comarkdown/comark-content#79, reverted to aliases in #83.
 * The layer was extracted in between and keeps this on purpose — don't "resync" it away.
 */
export default <RouterConfig>{
  routes: (routes) => {
    const landing = routes.find((r) => r.path === '/')
    const docs = routes.find((r) => r.path === '/:slug(.+)')

    const extra = []
    if (landing) extra.push({ ...landing, name: 'landing-pull', path: '/pull/:repo/:number(\\d+)' })
    if (docs) extra.push({ ...docs, name: 'docs-pull', path: '/pull/:repo/:number(\\d+)/:slug(.+)' })

    return [...routes, ...extra]
  },
}
