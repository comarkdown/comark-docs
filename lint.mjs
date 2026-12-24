// @ts-check
// A comark-linter config for sites extending this layer. Run `comark-lint` from the site's root:
//   comark-lint "content/**/*.md"
// next to a `comark-lint.config.ts` that re-exports it: `export { default } from 'comark-docs/lint.mjs'`.
// Plain JavaScript, since Node won't strip types from a file in node_modules.
import { readdirSync } from 'node:fs'
import { basename, dirname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import emoji from 'comark/plugins/emoji'

const kebab = (/** @type {string} */ name) => name.replace(/[A-Z]/g, (c, i) => (i ? '-' : '') + c.toLowerCase())

/** The kebab-case names of the components in a folder and its subfolders. */
function componentsIn(/** @type {string} */ dir) {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map(file => basename(file).match(/^(\w+)\.(vue|ts)$/)?.[1])
    .filter(name => name !== undefined)
    .map(name => kebab(name))
}

const nuxtUi = dirname(fileURLToPath(import.meta.resolve('@nuxt/ui/components/Button.vue')))

// What the pages pass to `MarkdownDocument`: Nuxt UI's prose components and the layer's
// `app/components/content/`, which re-exports the Nuxt UI components Markdown uses, such as `::button`.
const components = [
  ...componentsIn(`${nuxtUi}/prose`),
  ...componentsIn(fileURLToPath(new URL('app/components/content', import.meta.url))),
]

/** One path segment of a page URL, by comark-content's rule (`utils/path.ts`), which no package exports. */
const urlPart = (/** @type {string} */ name) => (/^\d+(?:\.\d+)*(?:\.x)?$/.test(name)
  ? name
  : name.replace(/(\d+\.)?(.*)/, '$2').replace(/^index(\.draft)?$/, '').replace(/\.draft$/, ''))
  .normalize()
  .replace(/[^\p{L}\p{N}\p{M}\s$*_+~.()'"!\-:@]+/gu, '')
  .replace(/^[\s-]+|[\s-]+$/g, '')
  .replace(/[\s-]+/g, '-')

// Each page's URL, mapped to its file.
const pages = new Map()
for (const file of readdirSync('content', { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.md'))) {
  const path = file.slice(0, -3).split(sep).map(urlPart).filter(Boolean).join('/')
  pages.set(`/${path}`, `content/${file.split(sep).join('/')}`)
}

/** @type {import('comark-linter').Config} */
export default {
  components,
  // The layer parses `:smile:` shortcodes as emoji, not as inline components.
  plugins: [emoji()],
  links: {
    // Guides link a local dev server on purpose, for readers running it.
    skip: ['localhost'],
    routes: path => pages.get(path.replace(/\/$/, '') || '/'),
  },
}
