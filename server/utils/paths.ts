import type { ContentListFile } from 'comark-content'
import { useRuntimeConfig } from 'nuxt/server'
import type { PullPreviewPage } from '../../shared/types/pull'

/** Repo-relative content prefix (e.g. `docs/content/`), derived at build time by modules/config/. */
export function contentPrefix(): string {
  return `${useRuntimeConfig().docs.contentDir.replace(/\/$/, '')}/`
}

/**
 * The pages behind a pull request's changed files: changed ones read from `after`, removed ones from `before`.
 * A removal whose URL is still live (a rename keeping it) is dropped.
 */
export function changedPages(
  files: Array<{ path: string; removed: boolean }>,
  before: ContentListFile[],
  after: ContentListFile[]
): PullPreviewPage[] {
  const byFile = (items: ContentListFile[]) =>
    new Map(items.map((item) => [`${contentPrefix()}${item.meta.stem}${item.meta.extension}`, item]))
  const live = byFile(after)
  const old = byFile(before)

  const pages = files.flatMap(({ path, removed }) => {
    // comark-content gives `.navigation.yml` a path, but it's no page.
    const item = /\/\.navigation\.(?:ya?ml|json)$/.test(path) ? undefined : (removed ? old : live).get(path)
    return item ? [{ title: String(item.data.title || item.path), path: item.path, removed }] : []
  })
  const livePaths = new Set(pages.filter((page) => !page.removed).map((page) => page.path))
  return pages.filter((page) => !page.removed || !livePaths.has(page.path))
}
