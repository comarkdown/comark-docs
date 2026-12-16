import { repoSlug, WebhookVerificationError } from 'forges'
import { github } from 'forges/github'
import { invalidateByTag, waitUntil } from '@vercel/functions'
import { content } from '../content'
import { createError, defineEventHandler, getRequestURL, useRuntimeConfig } from 'nuxt/server'

// GitHub push webhook: moves the site to the new content commit and invalidates the pages that changed.
export default defineEventHandler(async (event) => {
  const secret = useRuntimeConfig().docs.webhookSecret || process.env.WEBHOOK_SECRET
  if (!secret) {
    throw createError({ status: 501, statusText: 'Revalidation webhook is not configured' })
  }

  // Checks `x-hub-signature-256` against the secret and turns the delivery into forge events.
  const events = await github({ webhookSecret: secret }).webhooks.ingest({ headers: event.req.headers, body: await event.req.text() }).catch((error) => {
    throw error instanceof WebhookVerificationError ? createError({ status: 401, statusText: 'Invalid signature' }) : error
  })
  const pushed = events.some(({ detail, repo }) => detail?.type === 'push' && detail.ref === `refs/heads/${targetBranch()}` && repo && repoSlug(repo) === githubRepo())
  if (!pushed) return { skipped: true }

  const { from, to, changed, removed, tags, urls } = await content.refresh()
  if (from === to) return { from, to, invalidated: [] }

  // Nuxt Content's Vercel preset tagged each response with what it read; Vercel takes 16 tags per call.
  // Vercel serves the cached pages once more, then renders them again in the background.
  for (let i = 0; i < tags.length; i += 16) await invalidateByTag(tags.slice(i, i + 16))

  // Lets the deployment call itself while Vercel Authentication is on (preview deploys).
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET
  const headers: Record<string, string> = bypass ? { 'x-vercel-protection-bypass': bypass } : {}
  const { origin } = getRequestURL(event, { xForwardedHost: true })
  // Warm pages, payloads and search artifacts in the background to stay within GitHub's 10-second timeout.
  waitUntil(Promise.allSettled(urls.warm.map((url) => fetch(new URL(url, origin), { headers }))))

  return { from, to, changed, removed, invalidated: tags, warmed: urls.warm }
})
