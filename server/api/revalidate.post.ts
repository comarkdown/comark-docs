import { verify } from '@octokit/webhooks-methods'
import { rawUrl } from '#agent-discovery'
import { DEFAULT_CONTENT_NAME } from 'comark-content'
import { invalidateByTag, waitUntil } from '@vercel/functions'

/** Vercel's documented limit for one bulk tag purge. */
const MAX_TAGS_PER_CALL = 16

/** A push touching many pages yields one tag per page and raw twin, so the log prints only the first ones. */
const MAX_LOGGED_TAGS = 10

export default defineEventHandler(async (event) => {
  const { docs } = useRuntimeConfig(event)
  const secret = docs.webhookSecret || process.env.WEBHOOK_SECRET
  if (!secret) {
    throw createError({ statusCode: 501, statusMessage: 'Revalidation webhook is not configured' })
  }

  const signature = getHeader(event, 'x-hub-signature-256')
  if (!signature) {
    throw createError({ statusCode: 401, statusMessage: 'Missing signature' })
  }

  const raw = await readRawBody(event, 'utf8')
  if (!raw) {
    throw createError({ statusCode: 400, statusMessage: 'Empty body' })
  }

  if (!(await verify(secret, raw, signature))) {
    throw createError({ statusCode: 401, statusMessage: 'Invalid signature' })
  }

  const requestId = getHeader(event, 'x-vercel-id') ?? getHeader(event, 'x-request-id') ?? 'local'
  const deliveryId = getHeader(event, 'x-github-delivery')
  const tag = `[revalidate:${requestId}${deliveryId ? `:${deliveryId}` : ''}]`
  const timings = createTimings()

  const githubEvent = getHeader(event, 'x-github-event')
  if (githubEvent !== 'push') {
    console.log(`${tag} skipped: ${githubEvent ?? 'unknown'} event`)
    return { ok: true, skipped: 'not-a-push-event', event: githubEvent }
  }

  const payload = JSON.parse(raw) as GitHubPushPayload
  const branch = targetBranch()
  const contentDir = docs.contentDir
  const expectedRef = `refs/heads/${branch}`

  const repo = githubRepo()
  if (payload.repository?.full_name && payload.repository.full_name !== repo) {
    console.log(`${tag} skipped: repo=${payload.repository.full_name} !== expected=${repo}`)
    return { ok: true, skipped: 'wrong-repo', expected: repo, received: payload.repository.full_name }
  }

  if (payload.ref !== expectedRef) {
    console.log(`${tag} skipped: ref=${payload.ref} !== expected=${expectedRef}`)
    return { ok: true, skipped: 'non-target-branch', expected: expectedRef, received: payload.ref }
  }

  const changes = changesForPush(contentDir, payload.commits ?? [])
  if (!changes.upserted.length && !changes.removed.length && !changes.navTouched) {
    return { ok: true, skipped: 'no-content-changes' }
  }

  // Diffed against the live prod instance, already warm
  const { headSha, pagePaths, navChanged } = await timings.time('rebuild', async () => {
    const outdated = await getProdContent()
    await outdated.init()
    const oldItems = { ...(await outdated.manifest()).items }

    // Refresh the content SHA
    const headSha = await resolveContentSha(branch, contentDir, { refresh: true })

    // Throwaway instance: the diff needs the index only.
    // It lands in the commit's cache namespace to be reused by the prod warm below.
    const fresh = contentAt(headSha)
    await fresh.init()
    const newItems = (await fresh.manifest()).items
    await fresh.dispose()

    return { headSha, ...diffContent(changes, oldItems, newItems) }
  })

  // Navigation renders on every page, so a change to it invalidates all of them through the shared tag.
  const tags = navChanged
    ? ['content']
    : [
        ...pagePaths.flatMap((path) => [contentTag(path), contentTag(new URL(rawUrl(event, path)).pathname)]),
        ...CONTENT_INDEXES.map(contentTag),
      ]

  // Per-commit search artifacts (ISR, immutable).
  const artifactBase = `/api/content/blob/${headSha}`
  const pathsToWarm = [`${artifactBase}/manifest.json`, `${artifactBase}/snapshot/${DEFAULT_CONTENT_NAME}.json`]

  console.log(
    `${tag} navChanged=${navChanged} ` +
      `(upserted=${changes.upserted.length}, removed=${changes.removed.length}, navConfig=${changes.navTouched}) | ` +
      `${tags.length} to invalidate, ${pathsToWarm.length} to warm | ${timings.format()}`
  )
  for (const cacheTag of tags.slice(0, MAX_LOGGED_TAGS)) console.log(`${tag}   invalidate\t${cacheTag}`)
  if (tags.length > MAX_LOGGED_TAGS) console.log(`${tag}   invalidate\t... (${tags.length} total)`)

  // Dev has no ISR cache to invalidate
  if (import.meta.dev) {
    return { ok: true, requestId, deliveryId, navChanged, tags, dev: true }
  }

  // Vercel serves each invalidated response stale once more, then renders it again in the background.
  await timings.time('invalidate', async () => {
    for (let i = 0; i < tags.length; i += MAX_TAGS_PER_CALL) await invalidateByTag(tags.slice(i, i + MAX_TAGS_PER_CALL))
  })

  const protocol = getRequestProtocol(event)
  const host = getRequestHost(event, { xForwardedHost: true })
  const baseURL = `${protocol}://${host}`

  // Lets the deployment call itself while Vercel Authentication is on (preview deploys).
  const headers: Record<string, string> = process.env.VERCEL_AUTOMATION_BYPASS_SECRET
    ? { 'x-vercel-protection-bypass': process.env.VERCEL_AUTOMATION_BYPASS_SECRET }
    : {}

  // Vercel's native waitUntil, not Nitro's `event.waitUntil` — that one can orphan async work here.
  waitUntil(
    (async () => {
      const results = await timings.time('warm', () =>
        Promise.allSettled(
          pathsToWarm.map((path) =>
            $fetch(path, { baseURL, method: 'GET', headers }).catch((error) => {
              console.error(`${tag}   ✗ ${path}`, error?.statusCode ?? error?.message ?? error)
              throw error
            })
          )
        )
      )

      const warmed = results.filter((r) => r.status === 'fulfilled').length
      console.log(
        `${tag} complete: ${tags.length} invalidated, ${warmed} warmed, ${results.length - warmed} failed | ` +
          `${timings.format()} | total=${timings.since()}ms`
      )
    })()
  )

  return {
    ok: true,
    requestId,
    deliveryId,
    navChanged,
    manifest: { upserted: changes.upserted, removed: changes.removed },
    tags,
  }
})
