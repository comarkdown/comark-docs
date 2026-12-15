import { repoSlug, WebhookVerificationError, type ForgeEvent } from 'forges'
import { github } from 'forges/github'
import { rawUrl } from '#agent-discovery'
import { dangerouslyDeleteByTag, invalidateByTag, waitUntil } from '@vercel/functions'
import { content } from '../content'
import { createError, defineEventHandler, getRequestHeader, getRequestHost, getRequestProtocol, useRuntimeConfig } from 'nuxt/server'

/** Vercel's documented limit for one bulk tag purge. */
const MAX_TAGS_PER_CALL = 16

/** A push touching many pages yields one tag per page and raw twin, so the log prints only the first ones. */
const MAX_LOGGED_TAGS = 10

export default defineEventHandler(async (event) => {
  const { docs } = useRuntimeConfig()
  const secret = docs.webhookSecret || process.env.WEBHOOK_SECRET
  if (!secret) {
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
  const { from, to, changed, removed, navigation, urls } = await timings.time('refresh', () => content.refresh())
  // Unpinned in dev, so `from` and `to` are both undefined there.
  if (from && from === to) {
    return { ok: true, skipped: 'no-content-changes' }
  }

  // Navigation renders on every page, so a change to it invalidates all of them through the shared tag.
  // A removed page is invalidated too, so it stops being served.
  const tags = navigation
    ? ['content']
    : [
        ...[...changed, ...removed].filter(isPagePath).flatMap((path) => [contentTag(path), contentTag(new URL(rawUrl(event, path)).pathname)]),
        ...CONTENT_INDEXES.map(contentTag),
      ]

  // Search follows a redirect to the new commit's artifacts (`at/<to>`), so these are warm before the redirect is purged.
  const { warm: pathsToWarm, purge } = urls

  console.log(
    `${tag} ${from?.slice(0, 7) ?? 'none'} -> ${to?.slice(0, 7) ?? 'none'} navigation=${navigation} ` +
      `(changed=${changed.length}, removed=${removed.length}) | ` +
      `${tags.length} to invalidate, ${pathsToWarm.length} to warm, ${purge.length} to purge | ${timings.format()}`
  )
  for (const cacheTag of tags.slice(0, MAX_LOGGED_TAGS)) console.log(`${tag}   invalidate\t${cacheTag}`)
  if (tags.length > MAX_LOGGED_TAGS) console.log(`${tag}   invalidate\t... (${tags.length} total)`)

  // Dev has no ISR cache to invalidate
  if (import.meta.dev) {
    return { ok: true, requestId, deliveryId, navigation, tags, purge, dev: true }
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

      // Deleted, not invalidated: a stale redirect would send search back to the previous commit once more.
      await timings.time('purge', async () => {
        const purgeTags = purge.map(contentTag)
        for (let i = 0; i < purgeTags.length; i += MAX_TAGS_PER_CALL) await dangerouslyDeleteByTag(purgeTags.slice(i, i + MAX_TAGS_PER_CALL))
      })

      const warmed = results.filter((r) => r.status === 'fulfilled').length
      console.log(
        `${tag} complete: ${tags.length} invalidated, ${warmed} warmed, ${results.length - warmed} failed, ${purge.length} purged | ` +
          `${timings.format()} | total=${timings.since()}ms`
      )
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
    tags,
    purge,
  }
})
