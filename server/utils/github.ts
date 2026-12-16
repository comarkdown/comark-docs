import { createHash, timingSafeEqual } from 'node:crypto'
import { createStorage } from 'unstorage'
import { github } from 'forges/github'
import { createError, getRouterParam, useRuntimeConfig, type RequestEvent } from 'nuxt/server'

/** Constant-time string comparison. */
export function safeCompare(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest()
  const hb = createHash('sha256').update(b).digest()
  return timingSafeEqual(ha, hb)
}

export function githubRepo(): string {
  const { docs } = useRuntimeConfig()
  const owner = docs.github.owner || process.env.VERCEL_GIT_REPO_OWNER
  const slug = docs.github.repo || process.env.VERCEL_GIT_REPO_SLUG
  if (!owner || !slug) {
    throw new Error(
      'The content repository is not configured: set `comarkDocs.github` / NUXT_DOCS_GITHUB_OWNER + NUXT_DOCS_GITHUB_REPO (auto-inferred from git and on Vercel Git-connected deployments)'
    )
  }
  return `${owner}/${slug}`
}

export function githubToken(): string | undefined {
  const { docs } = useRuntimeConfig()
  return docs.githubToken || process.env.GITHUB_TOKEN || undefined
}

/** A forges GitHub provider, authenticated with {@link githubToken} when one is set. */
export function githubProvider() {
  const token = githubToken()
  return github(token ? { auth: { type: 'token', token } } : {})
}

/** Production branch, resolved per request: content pushes skip redeploys (`vercel.json` `ignoreCommand`). */
export function targetBranch(): string {
  return process.env.VERCEL_GIT_COMMIT_REF || useRuntimeConfig().docs.github.branch || 'main'
}

/** How long preview decisions are trusted before GitHub is asked again. */
const PREVIEW_REF_TTL = 600

// Pull request → head commit decisions, shared across every instance.
const refStorage = createStorage({ driver: refCacheDriver(PREVIEW_REF_TTL) })

/** Sentinel for a denied preview, cached like a decision so a denied number doesn't cost a GitHub call each time. */
const UNRESOLVED = '\0unresolved'

/** Label a maintainer adds to a fork PR to make it previewable. */
export const PREVIEW_LABEL = 'preview:enabled'

interface GitHubPullSummary {
  number: number
  head?: { sha?: string; repo?: { full_name?: string } | null }
  labels?: Array<{ name?: string }>
}

function githubHeaders(): Record<string, string> {
  const token = githubToken()
  return {
    Accept: 'application/vnd.github+json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
}

/** Whether a definitively missing resource caused this error (vs. a retryable failure). */
function isNotFound(error: unknown): boolean {
  const failure = error as { statusCode?: number; response?: { status?: number } }
  const status = failure.statusCode ?? failure.response?.status
  return status === 404
}

/**
 * A PR may be previewed when it comes from the content repo itself (its authors can push there anyway)
 * or when a maintainer vouched for it with the preview label.
 */
function pullAllowsPreview(pull: GitHubPullSummary): boolean {
  if (pull.head?.repo?.full_name === githubRepo()) return true
  return (pull.labels ?? []).some((label) => label.name === PREVIEW_LABEL)
}

/**
 * The `:repo` and `:number` params of `/pull/:repo/:number`, validated.
 * `:repo` names the content repo, the only one whose pull requests this site previews.
 */
export function pullTargetFromEvent(event: RequestEvent): { repo: string; number: number } {
  const repo = getRouterParam(event, 'repo')
  const number = parsePullNumber(getRouterParam(event, 'number') ?? '')
  if (!repo || repo !== githubRepo().split('/')[1] || !number) {
    throw createError({ status: 404, statusText: 'Unknown pull request' })
  }
  return { repo, number }
}

/**
 * Authorize a `/pull/:repo/:number` preview and resolve it to the PR's head commit SHA.
 *
 * Same-repo PRs are always previewable, fork PRs only with the `preview:enabled` label.
 * Cached for 10 minutes, so the preview follows new pushes and a removed label revokes it within that bound.
 */
export async function resolvePullPreviewSha(number: number): Promise<string> {
  const key = `preview:pr:${number}`
  const cached = await refStorage.getItem<string>(key)
  if (cached === UNRESOLVED) {
    throw createError({ status: 404, statusText: `No preview available for PR #${number}` })
  }
  if (cached) return cached

  const deny = async (): Promise<never> => {
    await refStorage.setItem(key, UNRESOLVED, { ttl: PREVIEW_REF_TTL })
    throw createError({ status: 404, statusText: `No preview available for PR #${number}` })
  }

  let pull: GitHubPullSummary
  try {
    pull = await $fetch<GitHubPullSummary>(`https://api.github.com/repos/${githubRepo()}/pulls/${number}`, {
      headers: githubHeaders(),
    })
  } catch (error: unknown) {
    if (isNotFound(error)) return deny()
    throw error
  }

  const sha = pull.head?.sha
  if (!sha || !pullAllowsPreview(pull)) return deny()

  await refStorage.setItem(key, sha, { ttl: PREVIEW_REF_TTL })
  return sha
}

export interface PullChanges {
  title: string
  url: string
  /** The merge base: the commit the PR's changes apply to, where its removed files still exist. */
  base: string
  files: Array<{ path: string; removed: boolean }>
}

/**
 * A PR's title, link and changed files at `sha`, the head `resolvePullPreviewSha` authorized.
 * Keyed by commit, so the file list always matches the content the preview serves.
 */
export async function fetchPullChanges(number: number, sha: string): Promise<PullChanges> {
  const key = `preview:pr-changes:${githubRepo()}:${number}:${sha}`
  const cached = await refStorage.getItem<PullChanges>(key)
  if (cached) return cached

  const pull = await $fetch<{ title: string; html_url: string; base: { sha: string } }>(
    `https://api.github.com/repos/${githubRepo()}/pulls/${number}`,
    { headers: githubHeaders() }
  )
  // Lists up to 300 files, plenty for a docs PR.
  const comparison = await $fetch<{
    merge_base_commit: { sha: string }
    files?: Array<{ filename: string; status: string; previous_filename?: string }>
  }>(`https://api.github.com/repos/${githubRepo()}/compare/${pull.base.sha}...${sha}`, { headers: githubHeaders() })

  const changes: PullChanges = {
    title: pull.title,
    url: pull.html_url,
    base: comparison.merge_base_commit.sha,
    files: (comparison.files ?? []).flatMap((file) => [
      { path: file.filename, removed: file.status === 'removed' },
      ...(file.status === 'renamed' && file.previous_filename ? [{ path: file.previous_filename, removed: true }] : []),
    ]),
  }
  await refStorage.setItem(key, changes, { ttl: PREVIEW_REF_TTL })
  return changes
}
