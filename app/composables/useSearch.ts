import type { SearchOptions, SearchResult } from 'comark-content'

/**
 * Full-text search over the active route's content, in Nuxt Content's worker (sqlite-wasm FTS5).
 * Production follows the commit the server serves (`/__nuxt_content/head`).
 * `/blob` and `/tree` load the snapshot of the commit they read, a pull request its preview endpoint, which follows its pushes.
 */
export function useSearch() {
  const content = useDocsContent()

  // Client-only: an SSR value gets baked into the page's ISR entry and would pin search to a stale commit.
  const { data: sha } = useAsyncData(
    () => `content-head:${content.value.apiBase}`,
    async () =>
      content.value.mode === 'prod' || content.value.mode === 'pull'
        ? null
        : $fetch<{ sha: string }>(`${content.value.apiBase}/head`)
            .then(({ sha }) => sha)
            .catch((error) => {
              console.error('[search] could not resolve the content head', error)
              return null
            }),
    { server: false, watch: [() => content.value.apiBase] }
  )

  // A commit's URL never changes, so the CDN keeps it. A new commit starts a new worker.
  const worker = useNuxtContentWorker({
    basePath: () => {
      if (content.value.mode === 'pull') return content.value.apiBase
      return content.value.mode !== 'prod' && sha.value ? `/api/content/blob/${sha.value}` : undefined
    },
  })

  const searchable = computed(() => content.value.mode === 'prod' || content.value.mode === 'pull' || Boolean(sha.value))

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
