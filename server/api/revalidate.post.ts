import { repoSlug, WebhookVerificationError, type ForgeEvent } from 'forges'
import { github } from 'forges/github'
import { rawUrl } from '#agent-discovery'
import { DEFAULT_CONTENT_NAME } from 'comark-content'
import { waitUntil } from '@vercel/functions'
import { content } from '../content'
import { createError, defineEventHandler, getRequestHeader, getRequestHost, getRequestProtocol, useRuntimeConfig } from 'nuxt/server'

/** Each re-render hits this same deployment, so the ceiling is about not stampeding ourselves. */
const REVALIDATE_CONCURRENCY = 8

/** Why a route was purged — one value per `addPath` call site below. */
type PurgeReason = 'page' | 'payload' | 'raw' | 'nav' | 'global'

/** Display/response order. */
const REASON_ORDER: PurgeReason[] = ['page', 'payload', 'raw', 'nav', 'global']

/** `nav` is the only unbounded reason (the whole site can be thousands of pages) — cap what the log prints. */
const MAX_LOGGED_PATHS_PER_REASON = 5

export default defineEventHandler(async (event) => {
  const { docs } = useRuntimeConfig()
  const secret = docs.webhookSecret || process.env.WEBHOOK_SECRET
  const bypassToken = docs.bypassToken || process.env.VERCEL_BYPASS_TOKEN
  if (!secret || !bypassToken) {
    throw createError({ status: 501, statusText: 'Revalidation webhook is not configured' })
  }

  // Checks `x-hub-signature-256` against the exact body bytes, then turns the delivery into normalised events.
  let events: ForgeEvent[]
  try {
    events = await github({ webhookSecret: secret }).webhooks.ingest({ headers: event.req.headers, body: await event.req.text() })
  } catch (error) {
    if (error instanceof WebhookVerificationError) throw createError({ status: 401, statusText: 'Invalid signature' })
    throw error
  }

  const requestId = getRequestHeader(event, 'x-vercel-id') ?? getRequestHeader(event, 'x-request-id') ?? 'local'
  const deliveryId = getRequestHeader(event, 'x-github-delivery')
  const tag = `[revalidate:${requestId}${deliveryId ? `:${deliveryId}` : ''}]`
  const timings = createTimings()

  // A branch creation or deletion is a `ref` event, not a push.
  const push = events.find((forgeEvent) => forgeEvent.detail?.type === 'push')
  if (push?.detail?.type !== 'push') {
    const githubEvent = getRequestHeader(event, 'x-github-event')
    console.log(`${tag} skipped: ${githubEvent ?? 'unknown'} event`)
    return { ok: true, skipped: 'not-a-push-event', event: githubEvent }
  }

  const expectedRef = `refs/heads/${targetBranch()}`

  const repo = githubRepo()
  const received = push.repo && repoSlug(push.repo)
  if (received && received !== repo) {
    console.log(`${tag} skipped: repo=${received} !== expected=${repo}`)
    return { ok: true, skipped: 'wrong-repo', expected: repo, received }
  }

  if (push.detail.ref !== expectedRef) {
    console.log(`${tag} skipped: ref=${push.detail.ref} !== expected=${expectedRef}`)
    return { ok: true, skipped: 'non-target-branch', expected: expectedRef, received: push.detail.ref }
  }

  // Moves production to the last commit touching the content directory, and compares it with the one served before.
  const { from, to, changed, removed, navigation } = await timings.time('refresh', () => content.refresh())
  // Unpinned in dev, so `from` and `to` are both undefined there.
  if (from && from === to) {
    return { ok: true, skipped: 'no-content-changes' }
  }

  const pathsToPurge = new Set<string>()
  const byReason = new Map<PurgeReason, Set<string>>()
  const rawPathFor = (path: string): string => new URL(rawUrl(event, path)).pathname

  /** Add a path to the purge set, and track it by reason for the breakdown log. */
  const addPath = (reason: PurgeReason, path: string): void => {
    if (pathsToPurge.has(path)) return
    pathsToPurge.add(path)
    const paths = byReason.get(reason) ?? new Set<string>()
    paths.add(path)
    byReason.set(reason, paths)
  }

  // A removed page is purged too, so it stops being served.
  for (const path of [...changed, ...removed].filter(isPagePath)) {
    addPath('page', path)
    addPath('payload', payloadUrlForPage(path))
    addPath('raw', rawPathFor(path))
  }

  // Navigation renders on every page, so a change to it re-renders all of them.
  if (navigation) {
    const { items } = await content.manifest()
    for (const item of Object.values(items)) {
      if (item.meta.kind !== 'document' || !isPagePath(item.path)) continue
      addPath('nav', item.path)
      addPath('nav', payloadUrlForPage(item.path))
      addPath('nav', rawPathFor(item.path))
    }
  }

  // Per-commit search artifacts (ISR, immutable).
  const artifactBase = `/api/content/blob/${to}`
  const pathsToWarm = to ? [`${artifactBase}/manifest.json`, `${artifactBase}/snapshot/${DEFAULT_CONTENT_NAME}.json`] : []

  // Any content change invalidates the global indexes: each is rebuilt from the whole tree.
  for (const path of ['/llms.txt', '/llms-full.txt', '/rss.xml', '/sitemap.xml', '/sitemap.md']) {
    addPath('global', path)
  }

  console.log(
    `${tag} ${from?.slice(0, 7) ?? 'none'} -> ${to?.slice(0, 7) ?? 'none'} navigation=${navigation} ` +
      `(changed=${changed.length}, removed=${removed.length}) | ` +
      `${pathsToPurge.size} to purge, ${pathsToWarm.length} to warm | ${timings.format()}`
  )

  logBreakdown(tag, byReason)
  for (const path of pathsToWarm) console.log(`${tag}   warm\t${path}`)

  // Dev has no ISR cache to purge
  if (import.meta.dev) {
    return {
      ok: true,
      requestId,
      deliveryId,
      navigation,
      routes: routesBreakdown(byReason),
      warm: pathsToWarm.length,
      dev: true,
    }
  }

  const protocol = getRequestProtocol(event)
  const host = getRequestHost(event, { xForwardedHost: true })
  const baseURL = `${protocol}://${host}`

  // Lets the deployment call itself while Vercel Authentication is on (preview deploys).
  const baseHeaders: Record<string, string> = process.env.VERCEL_AUTOMATION_BYPASS_SECRET
    ? { 'x-vercel-protection-bypass': process.env.VERCEL_AUTOMATION_BYPASS_SECRET }
    : {}

  // `x-prerender-revalidate` regenerates the ISR entry for the URL being fetched.
  const purgeHeaders = { ...baseHeaders, 'x-prerender-revalidate': bypassToken }

  // Vercel's native waitUntil, not Nitro's `event.waitUntil` — that one can orphan async work here.
  waitUntil(
    (async () => {
      const absent: string[] = []

      // The warm runs first:
      // - ISR cache manifest and snapshot for the new SHA
      // - Cache parsed items for the pages to purge and re-render
      const warmResults = await timings.time('warm', () =>
        settleInBatches(pathsToWarm, REVALIDATE_CONCURRENCY, (path) =>
          $fetch(path, { baseURL, method: 'GET', headers: baseHeaders }).catch((error) => {
            console.error(`${tag}   ✗ ${path}`, error?.statusCode ?? error?.message ?? error)
            throw error
          })
        )
      )

      const purgeResults = await timings.time('purge', () =>
        settleInBatches([...pathsToPurge], REVALIDATE_CONCURRENCY, (path) =>
          $fetch(path, { baseURL, method: 'GET', headers: purgeHeaders }).catch((error) => {
            // Content with no page of its own (e.g. a partial) has nothing cached to purge.
            if (error?.statusCode === 404) {
              absent.push(path)
              return
            }
            console.error(`${tag}   ✗ ${path}`, error?.statusCode ?? error?.message ?? error)
            throw error
          })
        )
      )

      const warmed = warmResults.filter((r) => r.status === 'fulfilled').length
      const failed = [...warmResults, ...purgeResults].filter((r) => r.status === 'rejected').length
      const purged = purgeResults.filter((r) => r.status === 'fulfilled').length - absent.length
      console.log(
        `${tag} complete: ${warmed} warmed, ${purged} purged, ${absent.length} absent, ` +
          `${failed} failed | ${timings.format()} | total=${timings.since()}ms`
      )
      logAbsent(tag, absent)
    })()
  )

  return {
    ok: true,
    requestId,
    deliveryId,
    from,
    to,
    navigation,
    pages: { changed, removed },
    routes: routesBreakdown(byReason),
  }
})

/** One log line per purged path, grouped by reason. */
function logBreakdown(tag: string, byReason: Map<PurgeReason, Set<string>>): void {
  for (const reason of REASON_ORDER) {
    const paths = byReason.get(reason)
    if (!paths?.size) continue

    const sorted = [...paths].sort()
    for (const path of sorted.slice(0, MAX_LOGGED_PATHS_PER_REASON)) {
      console.log(`${tag}   ${reason}\t${path}`)
    }
    if (sorted.length > MAX_LOGGED_PATHS_PER_REASON) {
      console.log(`${tag}   ${reason}\t... (${sorted.length} total)`)
    }
  }
}

/** One log line per absent path — expected to be empty. */
function logAbsent(tag: string, absent: string[]): void {
  for (const path of [...absent].sort()) {
    console.log(`${tag}   absent\t${path}`)
  }
}

/** Route counts by reason. */
function routesBreakdown(byReason: Map<PurgeReason, Set<string>>): { total: number } & Partial<Record<PurgeReason, number>> {
  const counts: Partial<Record<PurgeReason, number>> = {}
  for (const [reason, paths] of byReason) counts[reason] = paths.size

  const total = Object.values(counts).reduce((sum, count) => sum + (count ?? 0), 0)
  return { total, ...counts }
}

/** `Promise.allSettled` over `items`, at most `size` in flight. */
async function settleInBatches<T>(
  items: T[],
  size: number,
  fn: (item: T) => Promise<unknown>
): Promise<PromiseSettledResult<unknown>[]> {
  const results: PromiseSettledResult<unknown>[] = []
  for (let i = 0; i < items.length; i += size) {
    // Not `.map(fn)` — `map` passes the index, which lands in the callee's optional parameter.
    results.push(...(await Promise.allSettled(items.slice(i, i + size).map((item) => fn(item)))))
  }
  return results
}
