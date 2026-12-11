import { type ChildProcess, spawn } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// The built playground on a GitHub answered by `test/fixtures/github-mock.mjs`: a push is a new commit in its state file.
// `test/fixtures/vercel-cache-tags.mjs` echoes each response's cache tags, to check which responses a push invalidates.
const root = fileURLToPath(new URL('../..', import.meta.url))
const entry = join(root, 'playground/.output/server/index.mjs')
const mock = join(root, 'test/fixtures/github-mock.mjs')
const vercel = join(root, 'test/fixtures/vercel-cache-tags.mjs')
const REPO = 'comarkdown/comark-docs'
const SECRET = 'push-test-secret'
const CONFIGURATION = 'playground/content/1.getting-started/3.configuration.md'
const INSTALLATION = 'playground/content/1.getting-started/2.installation.md'

interface Commit { sha: string; message: string; files: Record<string, string> }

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

function commit(message: string, change: (files: Record<string, string>) => void): string {
  const files = { ...commits.at(-1)?.files }
  change(files)
  const sha = createHmac('sha1', 'mock').update(`${commits.length}:${message}`).digest('hex')
  commits.push({ sha, message, files })
  writeFileSync(statePath, JSON.stringify({ repo: REPO, branch: 'main', commits }))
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
  const { tags = [] } = (await response.json()) as { tags?: string[] }
  // The warm runs after the response: wait until no request arrived for a second.
  let seen = -1
  while (seen !== recorded.length) {
    seen = recorded.length
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  return [...tags.map((tag) => `invalidate ${tag}`), ...recorded].sort()
}

const head = async () => ((await (await fetch(`${baseURL}/api/content/head`)).json()) as { sha: string }).sha
const page = async (path: string) => (await fetch(`${baseURL}${path}`, { headers: { accept: 'text/html' } })).text()

const INDEXES = ['/llms-full.txt', '/llms.txt', '/rss.xml', '/sitemap.md', '/sitemap.xml']
const warm = (sha: string) => [`warm /api/content/blob/${sha}/manifest.json`, `warm /api/content/blob/${sha}/snapshot/default.json`]
// `/<page>.md` is served from a local fetch of `/raw/<page>.md`.
const pageUrls = (path: string) => [path, `${path}/_payload.json`, `/raw${path}.md`, `${path}.md`]
const URLS = [...pageUrls('/getting-started/configuration'), ...pageUrls('/getting-started/installation'), ...INDEXES]

/** Each URL's cache tags, before a push, as Vercel stored them with the cached response. */
async function cacheTags(): Promise<Record<string, string[]>> {
  const entries = await Promise.all(
    URLS.map(async (url) => {
      const response = await fetch(`${baseURL}${url}`, { headers: { accept: 'text/html' } })
      expect(response.status, url).toBe(200)
      return [url, response.headers.get('x-cache-tags')?.split(',') ?? []] as const
    })
  )
  return Object.fromEntries(entries)
}

/** The URLs a push's invalidations reach. */
const stale = (tagsByUrl: Record<string, string[]>, pushed: string[]) =>
  URLS.filter((url) => tagsByUrl[url]!.some((tag) => pushed.includes(`invalidate ${tag}`)))

describe('a push to the production branch', () => {
  const first = commit('initial', (files) => Object.assign(files, readTree(join(root, 'playground/content')), { 'README.md': '# Docs' }))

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
    server = spawn(process.execPath, ['--import', mock, '--import', vercel, entry], {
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

  it('moves to a commit changing one page, and invalidates the responses that read it', async () => {
    const tags = await cacheTags()
    const second = commit('edit configuration', (files) => {
      files[CONFIGURATION] += '\nPushed without a build.\n'
    })

    const pushed = await push([CONFIGURATION])
    expect(pushed).toEqual(
      [
        'invalidate content:path:/getting-started/configuration',
        'invalidate content:query',
        'invalidate content:search',
        ...warm(second),
      ].sort()
    )
    // The other indexes only read the navigation, which a body edit leaves alone; `/rss.xml` dates follow at its ISR expiry.
    expect(stale(tags, pushed)).toEqual([...pageUrls('/getting-started/configuration'), '/llms-full.txt'])
    expect(await head()).toBe(second)
    expect(await page('/getting-started/configuration')).toContain('Pushed without a build.')
    // Production search loads the new commit's index, which needs no pull request access on the token.
    expect((await fetch(`${baseURL}/api/content/blob/${second}/manifest.json`)).status).toBe(200)
  })

  it('invalidates every page when a title changes', async () => {
    const tags = await cacheTags()
    const third = commit('rename installation', (files) => {
      files[INSTALLATION] = files[INSTALLATION]!.replace(/^title: .*$/m, 'title: Setting up')
    })

    const pushed = await push([INSTALLATION])
    expect(pushed).toContain('invalidate content:navigation')
    // Every response that renders the navigation. Another page's markdown doesn't, so it stays cached.
    const markdown = ['/raw/getting-started/configuration.md', '/getting-started/configuration.md']
    expect(stale(tags, pushed)).toEqual(URLS.filter((url) => !markdown.includes(url)))
    expect(await head()).toBe(third)
    expect(await page('/getting-started/configuration')).toContain('Setting up')
  })

  it('stops serving a deleted page, and invalidates it', async () => {
    const fourth = commit('delete a page', (files) => {
      delete files['playground/content/pages/test.md']
    })

    // Removing a page changes the navigation, which every page reads.
    expect(await push([], ['playground/content/pages/test.md'])).toEqual(
      [
        'invalidate content:list',
        'invalidate content:navigation',
        'invalidate content:path:/pages/test',
        'invalidate content:query',
        'invalidate content:search',
        ...warm(fourth),
      ].sort()
    )
    const response = await fetch(`${baseURL}/pages/test`, { headers: { accept: 'text/html' } })
    expect(response.status).toBe(404)
    // Vercel caches the 404, so a push bringing the page back must reach it.
    expect(response.headers.get('x-cache-tags')?.split(',')).toContain('content:path:/pages/test')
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
