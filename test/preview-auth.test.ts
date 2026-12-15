import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolvePullPreviewSha } from '../server/utils/github'

/**
 * GitHub shares git objects across the fork network, so any fork's PR could render on this domain.
 * These tests pin the authorization rule: same-repo PRs pass, fork PRs only with the `preview:enabled` label.
 */

afterEach(() => {
  vi.unstubAllGlobals()
})

const REPO = 'comarkdown/comark-docs'

interface MockRoutes {
  /** `pulls/:number` result. */
  pull?: { number: number; head?: { sha?: string; repo?: { full_name?: string } | null }; labels?: Array<{ name?: string }> } | Error
}

function notFound(): Error {
  const error = new Error('Not Found') as Error & { statusCode: number }
  error.statusCode = 404
  return error
}

/** Stub `$fetch` with a URL-dispatched GitHub API. Returns the mock to assert on calls. */
function stubGitHub(routes: MockRoutes) {
  const fetch = vi.fn(async (url: string) => {
    const respond = (result: unknown) => {
      if (result instanceof Error) throw result
      if (result === undefined) throw new Error(`Unmocked GitHub call: ${url}`)
      return result
    }
    if (url.includes(`/repos/${REPO}/pulls/`)) return respond(routes.pull)
    throw new Error(`Unmocked GitHub call: ${url}`)
  })
  vi.stubGlobal('$fetch', fetch)
  return fetch
}

// The decision cache is module-level and shared across tests: every test uses its own PR number.
let unique = 0
function sha(): string {
  return `${(unique++).toString(16).padStart(4, '0')}a9c1e8b7d6a5f4e3c2b1a0f9e8d7c6b5a4938`.slice(0, 40)
}

describe('resolvePullPreviewSha', () => {
  let prNumber = 1000

  it('resolves a same-repo PR to its head commit', async () => {
    const commit = sha()
    const number = prNumber++
    stubGitHub({ pull: { number, head: { sha: commit, repo: { full_name: REPO } } } })
    await expect(resolvePullPreviewSha(number)).resolves.toBe(commit)
  })

  it('rejects a fork PR without the preview label', async () => {
    const number = prNumber++
    stubGitHub({
      pull: { number, head: { sha: sha(), repo: { full_name: 'attacker/comark-docs' } }, labels: [] },
    })
    await expect(resolvePullPreviewSha(number)).rejects.toMatchObject({ status: 404 })
  })

  it('resolves a fork PR once it carries the preview label', async () => {
    const commit = sha()
    const number = prNumber++
    stubGitHub({
      pull: {
        number,
        head: { sha: commit, repo: { full_name: 'contributor/comark-docs' } },
        labels: [{ name: 'preview:enabled' }],
      },
    })
    await expect(resolvePullPreviewSha(number)).resolves.toBe(commit)
  })

  it('rejects an unknown PR number', async () => {
    const number = prNumber++
    stubGitHub({ pull: notFound() })
    await expect(resolvePullPreviewSha(number)).rejects.toMatchObject({ status: 404 })
  })
})
