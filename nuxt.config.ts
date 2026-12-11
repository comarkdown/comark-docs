import { resolveModulePath } from 'exsolve'
import { defineNuxtConfig } from 'nuxt/config'
import { createResolver } from 'nuxt/kit'
import { LAYER_ICON_COLLECTIONS, layerIconAliases } from './utils/icons'

const { resolve } = createResolver(import.meta.url)

export default defineNuxtConfig({
  compatibilityDate: '2026-06-09',
  devtools: { enabled: true },
  modules: [
    // The layer's own modules go first: what config.ts seeds (`site`, `mcp`, `agentDiscovery`) has to be in
    // place before the modules that read it at setup. Nuxt queues a layer's `modules` before its scanned
    // `modules/` dir and dedupes by file path, so the extension is what keeps these from installing twice.
    resolve('./modules/config/index.ts'),
    resolve('./modules/css.ts'),
    '@nuxt/content',
    // By path from this layer: a module name in a layer's `modules` resolves from the app, which can hoist other
    // versions than the ones the layer's components and Nuxt UI's runtime import, and their `#build` templates
    // then disagree. @nuxt/icon goes first so Nuxt UI finds it installed instead of resolving its own.
    resolveModulePath('@nuxt/icon', { from: import.meta.url }),
    resolveModulePath('@nuxt/ui', { from: import.meta.url }),
    '@comark/vue',
    '@nuxtjs/robots',
    '@nuxtjs/sitemap',
    'nuxt-seo-utils',
    'nuxt-og-image',
    'nuxt-schema-org',
    '@nuxtjs/mcp-toolkit',
    'nuxt-llms',
    'nuxt-agent-discovery',
  ],
  ignore: ['content/**'],
  // `server/content.ts` declares the content, served live at a commit chosen at runtime.
  // Tags each response with the content it read, which the push webhook invalidates.
  content: { compatibilityVersion: 4, cacheTags: true },
  components: [
    // Markdown components keep the name Markdown addresses them by: `CodeExplorer`, not `ContentCodeExplorer`.
    // Not global: the pages pass them to `MarkdownDocument` themselves (see `app/utils/content-components.ts`).
    // Relative to this layer's srcDir: `~` would resolve to the site's.
    { path: 'components/content', pathPrefix: false },
    'components',
  ],
  // Publishes Nuxt's `nuxt.*` diagnostics channels; server/plugins/tracer.ts turns them into OTel spans.
  tracingChannel: true,
  ui: { content: true, prose: true },
  sitemap: {
    // Content is the source of truth: the app sources would only add the static Vue pages.
    excludeAppSources: true,
    sources: ['/api/__sitemap__/urls'],
    exclude: ['/tree/**', '/blob/**', '/pr/**'],
    // ISR caches it (`modules/config`). The module's own cache would serve it without reading content, so without its cache tags.
    cacheMaxAgeSeconds: 0,
  },
  // Markdown for agents: content negotiation on every page, `/raw/**`, the `llms.txt` bridge, `sitemap.md`,
  // the api-catalog, the MCP server card and Agent Skills. Every page negotiates, since the content sections
  // are only known at request time. The server card is seeded in modules/config.ts, where the site name is.
  agentDiscovery: {
    // comark sites build their own content instance, so the adapter is a file rather than auto-detected.
    source: resolve('./server/utils/agent-source.ts'),
    // Versioned previews serve HTML only. Layer and app `.vue` pages (`/logos` here) are excluded
    // automatically from the page routes, see modules/config.ts.
    excludePrefixes: { extend: ['/tree/', '/blob/', '/pr/'] },
    discovery: {
      // `server/routes/openapi.json.get.ts`, the one document the module cannot know about.
      links: [
        { href: '/openapi.json', rel: 'service-desc', type: 'application/vnd.oai.openapi+json', title: 'OpenAPI document: every route this site serves to agents', anchor: '/' },
        { href: '/rss.xml', rel: 'alternate', type: 'application/rss+xml', title: 'RSS feed of the documentation' },
      ],
    },
  },
  // The Fonts devtools tab loads devframe, which needs h3 v2, and `nuxt dev` crashes where h3 is kept on v1
  // (this workspace and comark-content override it to v1).
  fonts: { devtools: false },
  ogImage: { zeroRuntime: false },
  icon: {
    provider: 'server',
    fallbackToApi: 'client-only',
    serverBundle: { collections: LAYER_ICON_COLLECTIONS },
    // The layer's own SVGs, used as `i-comark-<file name>`. Registered at build time so the server bundle and
    // SSR know them: a runtime `addIcon()` only reaches the `@iconify/vue` copy it was imported from, which is
    // not the one `@nuxt/icon` renders with when a consumer installs two versions.
    customCollections: [{ prefix: 'comark', dir: resolve('./app/assets/icons') }],
    clientBundle: { scan: true },
  },
  vite: {
    resolve: {
      alias: { 'beautiful-mermaid': resolveModulePath('beautiful-mermaid', { from: import.meta.url }) },
    },
    worker: { format: 'es' },
    optimizeDeps: {
      include: [
        'beautiful-mermaid',
        'comark-docs > ai > @ai-sdk/gateway > @vercel/oidc',
        'js-yaml'
      ],
    },
  },
  llms: {
    prerender: false,
  },
  nitro: {
    alias: layerIconAliases(),
    externals: { inline: ['comark/'] },
    // MCP tool handlers reach the request through `useEvent()`.
    experimental: { asyncContext: true },
  },
  experimental: {
    payloadExtraction: 'client',
  },
  runtimeConfig: {
    assistant: {
      // Gateway model serving /api/assistant (can be overridden with NUXT_ASSISTANT_MODEL).
      model: 'anthropic/claude-sonnet-5',
    },
    public: {
      vercelEnv: process.env.VERCEL_ENV || 'development',
      mdc: {
        headings: {
          anchorLinks: {
            h2: true,
            h3: true,
            h4: true,
          },
        },
      },
    },
  },
})
