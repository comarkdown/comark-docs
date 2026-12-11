import { type ChildProcess, spawn } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readArtifact } from 'comark-content'

// The built playground on a GitHub answered by `test/fixtures/github-mock.mjs`: a push is a new commit in its state file.
const root = fileURLToPath(new URL('../..', import.meta.url))
const entry = join(root, 'playground/.output/server/index.mjs')
const mock = join(root, 'test/fixtures/github-mock.mjs')
const REPO = 'comarkdown/comark-docs'
const SECRET = 'push-test-secret'
const CONFIGURATION = 'playground/content/1.getting-started/3.configuration.md'
const INSTALLATION = 'playground/content/1.getting-started/2.installation.md'

interface Commit { sha: string; message: string; files: Record<string, string>; pull?: number }
interface Pull { number: number; sha: string; fork?: boolean; labels?: string[] }

function readTree(dir: string): Record<string, string> {
  const files: Record<string, string> = {}
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) Object.assign(files, readTree(path))
    else files[relative(root, path)] = readFileSync(path, 'utf8')
  }
  return files
}

const stateDir = mkdtempSync(join(tmpdir(), 'comark-docs-push-'))
const statePath = join(stateDir, 'state.json')
const commits: Commit[] = []
const pulls: Pull[] = []

/** A commit on `main`, or the head of pull request `pull` on top of it. */
function commit(message: string, change: (files: Record<string, string>) => void, pull?: Omit<Pull, 'sha'>): string {
  const files = { ...commits.findLast((commit) => !commit.pull)?.files }
  change(files)
  const sha = createHmac('sha1', 'mock').update(`${commits.length}:${message}`).digest('hex')
  commits.push({ sha, message, files, pull: pull?.number })
  if (pull) pulls.push({ ...pull, sha })
  writeFileSync(statePath, JSON.stringify({ repo: REPO, branch: 'main', commits, pulls }))
  return sha
}

/** The warm-up requests the webhook sends to "its own deployment", which points at this recorder. */
const recorded: string[] = []
let recorder: Server
let server: ChildProcess
let baseURL: string
let recorderHost: string

async function listen(target: Server): Promise<number> {
  await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve))
  return (target.address() as AddressInfo).port
}

async function freePort(): Promise<number> {
  const probe = createServer()
  const port = await listen(probe)
  await new Promise((resolve) => probe.close(resolve))
  return port
}

async function push(modified: string[], removed: string[] = []) {
  const body = JSON.stringify({
    ref: 'refs/heads/main',
    repository: { full_name: REPO },
    commits: [{ added: [], removed, modified }],
  })
  const signature = `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`
  recorded.length = 0
  const response = await fetch(`${baseURL}/api/revalidate`, {
    method: 'POST',
    body,
    headers: {
      'content-type': 'application/json',
      'x-github-event': 'push',
      'x-hub-signature-256': signature,
      'x-forwarded-host': recorderHost,
    },
  })
  expect(response.status, await response.clone().text()).toBe(200)
  const { tags = [], purge = [] } = (await response.json()) as { tags?: string[]; purge?: string[] }
  // The warm runs after the response: wait until no request arrived for a second.
  let seen = -1
  while (seen !== recorded.length) {
    seen = recorded.length
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  return [...tags.map((tag) => `invalidate ${tag}`), ...purge.map((url) => `purge ${url}`), ...recorded].sort()
}

/** The commit search loads, as the browser asks for it. */
const head = async () => ((await (await fetch(`${baseURL}/__nuxt_content/head/default.json`)).json()) as { ref: string }).ref
const page = async (path: string) => (await fetch(`${baseURL}${path}`, { headers: { accept: 'text/html' } })).text()

/** The search database's documents at `url`, as the worker loads them. */
async function searchSnapshot(url: string): Promise<string> {
  const response = await fetch(`${baseURL}${url}`)
  expect(response.status, url).toBe(200)
  return JSON.stringify(await readArtifact(await response.json()))
}

const GLOBALS = ['/llms-full.txt', '/llms.txt', '/rss.xml', '/sitemap.md', '/sitemap.xml'].map((path) => `invalidate content:${path}`)
const warm = (sha: string) => [`warm /__nuxt_content/at/${sha}/manifest/default.json`, `warm /__nuxt_content/at/${sha}/snapshot/default.json`]
/** `refresh().urls.purge`: the head search follows, and the handler routes the change touched. */
const purge = (paths: string[], navigation = false) =>
  ['head.json', 'head/default.json', 'manifest.json', 'manifest/default.json', 'snapshot/default.json', ...(navigation ? ['navigation'] : []), ...paths.map((path) => `get${path}`)].map(
    (url) => `purge /__nuxt_content/${url}`
  )
// A page's `_payload.json` carries the page's tag, so only the raw twin needs its own.
const pageInvalidations = (path: string) => [`invalidate content:${path}`, `invalidate content:/raw${path === '/' ? '/index' : path}.md`]

beforeAll(async () => {
  recorder = createServer((req, res) => {
    recorded.push(`warm ${req.url}`)
    res.setHeader('content-type', 'application/json')
    res.end('{}')
  })
  recorderHost = `127.0.0.1:${await listen(recorder)}`

  const port = await freePort()
  baseURL = `http://127.0.0.1:${port}`
  const { VERCEL_GIT_COMMIT_REF: _ref, ...env } = process.env
  server = spawn(process.execPath, ['--import', mock, entry], {
    env: {
      ...env,
      NUXT_APP_SECRET: randomBytes(32).toString('base64'),
      GITHUB_MOCK_STATE: statePath,
      GITHUB_TOKEN: 'mock-token',
      NUXT_DOCS_GITHUB_BRANCH: 'main',
      NUXT_DOCS_WEBHOOK_SECRET: SECRET,
      VERCEL_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  const deadline = Date.now() + 30_000
  while (!(await fetch(`${baseURL}/robots.txt`).catch(() => undefined))) {
    if (Date.now() > deadline || server.exitCode !== null) throw new Error('The playground server did not start')
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
})

afterAll(() => {
  server?.kill()
  recorder?.close()
})

const first = commit('initial', (files) => Object.assign(files, readTree(join(root, 'playground/content')), { 'README.md': '# Docs' }))

describe('a push to the production branch', () => {
  it('refuses a push signed with another secret, and invalidates nothing', async () => {
    recorded.length = 0
    const body = JSON.stringify({ ref: 'refs/heads/main', repository: { full_name: REPO }, commits: [] })
    const response = await fetch(`${baseURL}/api/revalidate`, {
      method: 'POST',
      body,
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'push',
        'x-hub-signature-256': `sha256=${createHmac('sha256', 'wrong-secret').update(body).digest('hex')}`,
        'x-forwarded-host': recorderHost,
      },
    })
    expect(response.status).toBe(401)
    expect(recorded).toEqual([])
  })

  it('serves the last commit touching the content directory', async () => {
    expect(await head()).toBe(first)
    expect(await page('/getting-started/configuration')).not.toContain('Pushed without a build.')
  })

  it('moves to a commit changing one page, and invalidates that page and the global indexes', async () => {
    const second = commit('edit configuration', (files) => {
      files[CONFIGURATION] += '\nPushed without a build.\n'
    })

    expect(await push([CONFIGURATION])).toEqual(
      [...pageInvalidations('/getting-started/configuration'), ...GLOBALS, ...purge(['/getting-started/configuration']), ...warm(second)].sort()
    )
    expect(await head()).toBe(second)
    expect(await page('/getting-started/configuration')).toContain('Pushed without a build.')
  })

  it('moves search to the new commit', async () => {
    const second = await head()
    expect(await searchSnapshot(`/__nuxt_content/at/${second}/snapshot/default.json`)).toContain('Pushed without a build.')

    // A browser that read the head before the push is sent to the commit served now.
    const stale = await fetch(`${baseURL}/__nuxt_content/at/${first}/snapshot/default.json`, { redirect: 'manual' })
    expect(stale.status).toBe(302)
    expect(new URL(stale.headers.get('location')!, stale.url).pathname).toBe(`/__nuxt_content/at/${second}/snapshot/default.json`)
  })

  it('invalidates every page when a title changes', async () => {
    const third = commit('rename installation', (files) => {
      files[INSTALLATION] = files[INSTALLATION]!.replace(/^title: .*$/m, 'title: Setting up')
    })

    // Every page, payload, raw twin and index carries `content`.
    expect(await push([INSTALLATION])).toEqual(['invalidate content', ...purge(['/getting-started/installation'], true), ...warm(third)].sort())
    expect(await head()).toBe(third)
    expect(await page('/getting-started/configuration')).toContain('Setting up')
  })

  it('stops serving a deleted page, and invalidates it', async () => {
    const fourth = commit('delete a page', (files) => {
      delete files['playground/content/pages/test.md']
    })

    // Removing a page changes the navigation, and the shared tag covers the removed page too.
    expect(await push([], ['playground/content/pages/test.md'])).toEqual(['invalidate content', ...purge(['/pages/test'], true), ...warm(fourth)].sort())
    const response = await fetch(`${baseURL}/pages/test`, { headers: { accept: 'text/html' } })
    expect(response.status).toBe(404)
  })

  it('leaves the served commit alone for a push that changes no content', async () => {
    const served = await head()
    commit('code only', (files) => {
      files['README.md'] = '# Docs, edited'
    })

    expect(await push(['README.md'])).toEqual([])
    expect(await head()).toBe(served)
  })
})

describe('a pull request preview', () => {
  const PROPOSED = 'Proposed in a pull request.'
  const propose = (files: Record<string, string>) => {
    files[CONFIGURATION] += `\n${PROPOSED}\n`
  }
  const sameRepo = commit('same-repo pull request', propose, { number: 7 })
  commit('fork pull request', propose, { number: 8, fork: true })
  const labelled = commit('labelled fork pull request', propose, { number: 9, fork: true, labels: ['preview:enabled'] })

  it.each([7, 9])('renders the head of #%i under /pull/:repo/:number, kept out of search engines', async (number) => {
    const response = await fetch(`${baseURL}/pull/comark-docs/${number}/getting-started/configuration`, { headers: { accept: 'text/html' } })
    expect(response.status).toBe(200)
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    expect(await response.text()).toContain(PROPOSED)
  })

  it.each([
    [7, sameRepo],
    [9, labelled],
  ])('searches the head of #%i, at a URL pinned to it', async (number, sha) => {
    const head = await fetch(`${baseURL}/api/content/pull/comark-docs/${number}/head`)
    expect(await head.json()).toEqual({ sha })
    expect(await searchSnapshot(`/api/content/pull/comark-docs/${number}/blob/${sha}/snapshot/default.json`)).toContain(PROPOSED)
  })

  // Same-repo pull requests and fork pull requests labelled `preview:enabled` only, and only the head commit.
  it.each([
    '/pull/comark-docs/8/getting-started/configuration',
    '/pull/comark-docs/404/getting-started/configuration',
    '/pull/nuxt/7/getting-started/configuration',
    '/api/content/pull/comark-docs/8/head',
    '/api/content/pull/nuxt/7/manifest.json',
    `/api/content/pull/comark-docs/7/blob/${first}/snapshot/default.json`,
  ])('%s returns a 404', async (path) => {
    expect((await fetch(`${baseURL}${path}`, { headers: { accept: 'text/html' } })).status).toBe(404)
  })
})
