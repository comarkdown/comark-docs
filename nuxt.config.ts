import { resolveModulePath } from 'exsolve'
import { defineNuxtConfig } from 'nuxt/config'
import { createResolver } from 'nuxt/kit'
import { LAYER_ICON_COLLECTIONS, layerIconAliases } from './utils/icons'

const { resolve } = createResolver(import.meta.url)
const NUXT_UI = resolveModulePath('@nuxt/ui', { from: import.meta.url })

export default defineNuxtConfig({
  compatibilityDate: '2026-06-09',
  devtools: { enabled: true },
  modules: [
    // The layer's own modules go first: what config.ts seeds (`site`, `mcp`, `agentDiscovery`) has to be in
    // place before the modules that read it at setup. Nuxt queues a layer's `modules` before its scanned
    // `modules/` dir and dedupes by file path, so the extension is what keeps these from installing twice.
    resolve('./modules/config/index.ts'),
    resolve('./modules/css.ts'),
    // Nuxt UI and @nuxt/icon by path, not by name: a module name resolves from the app, while the layer's own
    // components import `@nuxt/ui/...` and Nuxt UI's `Icon` imports the icon runtime from the copies installed
    // here. When the app hoists other versions, the module that writes the `#build` templates and the runtime that
    // reads them disagree (`useImage` missing from `#build/ui-image-component`, `#build/nuxt-icon-svg` not found).
    // Nuxt UI then finds @nuxt/icon already installed instead of resolving its own by name.
    resolveModulePath('@nuxt/icon', { from: NUXT_UI }),
    NUXT_UI,
    '@comark/vue',
    '@nuxtjs/robots',
    '@nuxtjs/sitemap',
    'nuxt-seo-utils',
    'nuxt-og-image',
    'nuxt-schema-org',
    '@nuxtjs/mcp-toolkit',
    'nuxt-llms',
    'nuxt-workers',
    'nuxt-agent-discovery',
  ],
  ignore: ['content/**'],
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
      // Pre-bundling would break the wasm/worker assets sqlite loads relative to its module URL.
      exclude: ['@sqlite.org/sqlite-wasm'],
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
    vercel: {
      config: {
        bypassToken: process.env.VERCEL_BYPASS_TOKEN,
      },
    },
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
