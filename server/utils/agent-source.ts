import { createComarkSource } from '#agent-discovery/comark'
import { content } from '../content'

/**
 * Content adapter behind nuxt-agent-discovery: the raw markdown route, `sitemap.md`, the `llms.txt`
 * bridge and the MCP helpers all read production content through it. Versioned previews (`/tree`,
 * `/blob`, `/pull`) are excluded from negotiation in nuxt.config.ts and keep serving HTML.
 */
export default createComarkSource(() => ({
  navigation: () => content.navigation(),
  // The YAML plugin parses `.navigation.yml` with `kind: 'document'`.
  async get(path) {
    const item = await content.get(path)
    return item?.meta.extension === '.md' ? item : null
  },
}))
