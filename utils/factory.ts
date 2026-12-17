import type { Tracer } from '@opentelemetry/api'
import type { ComarkPlugin } from 'comark'
import * as comarkContentModule from 'comark-content'
import type { ContentOptions } from 'comark-content'
import markdown from 'comark-content/plugins/markdown'
import yaml from 'comark-content/plugins/yaml'
import tracingOtel from 'comark-content/plugins/tracing/otel'
import linkify from 'comark/plugins/linkify'
import html from 'comark/plugins/html'
import components from 'comark/plugins/components'
import attributes from 'comark/plugins/attributes'
import alert from 'comark/plugins/alert'
import taskList from 'comark/plugins/task-list'
import security from 'comark/plugins/security'
import emoji from 'comark/plugins/emoji'
import toc from 'comark/plugins/toc'
import mermaid from '@comark/plugin-beautiful-mermaid'
import { contentTracer } from '../server/utils/tracer.ts'

// comark-content renamed `comarkContent()` to `createContent()` (comarkdown/comark-content#216).
// Accept both until the layer requires a comark-content release with the rename.
type ContentFactory<M> = M extends { createContent: infer F } ? F : M extends { comarkContent: infer F } ? F : never
const createContent = ((comarkContentModule as Record<string, unknown>).createContent ?? (comarkContentModule as Record<string, unknown>).comarkContent) as ContentFactory<typeof comarkContentModule>

/** Frontmatter kept in the manifest, so `list()` and `navigation()` render without reading bodies. */
const LISTING_FIELDS = ['title', 'description', 'navigation', 'icon', 'layout']

// Bump CONTENT_PARSER_VERSION in `server/utils/cache.ts` when these plugins or their options change cached output.
// The highlighter is the site's choice (`comarkDocs.highlighter`), so it is passed in.
// comark-content's markdown plugin installs only `frontmatter` from comark-content 0.8, so list the
// syntax Comark used to install by default: autolinks, raw HTML, components (`::note`), attributes,
// GitHub alerts, and task lists. Sites on the layer may rely on any of them.
const comarkPlugins = (highlighter: ComarkPlugin) => [
  linkify(),
  html(),
  components(),
  attributes(),
  alert(),
  taskList(),
  mermaid({ theme: 'zinc-light', themeDark: 'zinc-dark' }),
  highlighter,
  toc({ depth: 3 }),
  emoji(),
  security({
    blockedTags: ['script', 'iframe', 'embed', 'form', 'base', 'meta', 'link', 'style'],
    allowDataImages: false,
  }),
]

/**
 * The parser, in one place for:
 * - The build-time snapshot
 * - The runtime instance
 */
function create(options: Pick<ContentOptions, 'source' | 'cache' | 'basePath'>, highlighter: ComarkPlugin, tracer?: Tracer) {
  return createContent({
    source: options.source,
    plugins: [
      markdown({
        comark: { plugins: comarkPlugins(highlighter) },
        listingFields: LISTING_FIELDS,
      }),
      yaml({ listingFields: LISTING_FIELDS }),
      tracer && tracingOtel({ tracer }),
    ],
    cache: options.cache,
    basePath: options.basePath,
  })
}

/** An instance serving requests: traced, and cached per content SHA. */
export function createRuntimeContentInstance(
  options: Pick<ContentOptions, 'source' | 'cache' | 'basePath'>,
  highlighter: ComarkPlugin,
) {
  return create(options, highlighter, contentTracer())
}

/**
 * The throwaway instance the build-time snapshot is parsed with (`modules/snapshot/`).
 */
export function createBuildContentInstance(options: Pick<ContentOptions, 'source'>, highlighter: ComarkPlugin) {
  return create(options, highlighter)
}
