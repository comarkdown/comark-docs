import type { SearchOptions, SearchResult } from 'comark-content'

/**
 * Full-text search over the active route's content, in Nuxt Content's worker (sqlite-wasm FTS5).
 * Production loads `/__nuxt_content/snapshot/default.json`, which redirects to the commit the server serves.
 * A pull request loads its preview endpoint, which follows its pushes.
 */
export function useSearch() {
  const content = useDocsContent()
  const worker = useNuxtContentWorker({ basePath: () => (content.value.mode === 'pull' ? content.value.apiBase : undefined) })

  function warmup() {
    worker.warmup().catch((error) => console.error('[search] could not load the search database', error))
  }

  if (import.meta.client) {
    onNuxtReady(warmup)
  }

  async function search(query: string, opts?: SearchOptions): Promise<SearchResult[]> {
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
