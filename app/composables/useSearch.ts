import type { SearchOptions, SearchResult } from 'comark-content'

/**
 * Full-text search over the active route's content, in Nuxt Content's worker (sqlite-wasm FTS5).
 * Loaded from the per-commit snapshot of the commit the route serves.
 */
export function useSearch() {
  const content = useDocsContent()
  const sha = inject<Ref<string | null | undefined>>('sha', ref(null))

  // The URL never changes for a commit, so the CDN keeps it. A new commit starts a new worker.
  const worker = useNuxtContentWorker({ basePath: () => (sha.value ? `/api/content/blob/${sha.value}` : undefined) })

  // Production in dev has no commit: the worker reads the dev server, which follows the working tree.
  const searchable = computed(() => Boolean(sha.value) || (import.meta.dev && content.value.mode === 'prod'))

  function warmup() {
    if (searchable.value) worker.warmup().catch((error) => console.error('[search] could not load the search database', error))
  }

  if (import.meta.client) {
    onNuxtReady(warmup)
    watch(searchable, warmup)
  }

  async function search(query: string, opts?: SearchOptions): Promise<SearchResult[]> {
    if (!searchable.value) return []
    return prefixSearchResults(
      await worker.search(query, { limit: 25, snippet: { columns: ['content'] }, ...opts }),
      content.value.routeBase,
    )
  }

  return {
    search,
    status: worker.status,
    warmup,
  }
}
