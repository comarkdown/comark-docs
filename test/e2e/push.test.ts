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
const root = fileURLToPath(new URL('../..', import.meta.url))
const entry = join(root, 'playground/.output/server/index.mjs')
const mock = join(root, 'test/fixtures/github-mock.mjs')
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

/** The requests the webhook sends to "its own deployment", which points at this recorder. */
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
  // The purge runs after the response: wait until no request arrived for a second.
  let seen = -1
  while (seen !== recorded.length) {
    seen = recorded.length
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  return [...recorded].sort()
}

const head = async () => ((await (await fetch(`${baseURL}/api/content/head`)).json()) as { sha: string }).sha
const page = async (path: string) => (await fetch(`${baseURL}${path}`, { headers: { accept: 'text/html' } })).text()

const GLOBALS = ['/llms-full.txt', '/llms.txt', '/rss.xml', '/sitemap.md', '/sitemap.xml'].map((path) => `purge ${path}`)
const warm = (sha: string) => [`warm /api/content/blob/${sha}/manifest.json`, `warm /api/content/blob/${sha}/snapshot/default.json`]
const pagePurges = (path: string) => [
  `purge ${path}`,
  // Nuxt 4.7 adds no `_b` build query to the payload URL of a cached route: the ISR rules cache every page.
  `purge ${path === '/' ? '' : path}/_payload.json`,
  `purge /raw${path === '/' ? '/index' : path}.md`,
]

describe('a push to the production branch', () => {
  const first = commit('initial', (files) => Object.assign(files, readTree(join(root, 'playground/content')), { 'README.md': '# Docs' }))

  beforeAll(async () => {
    recorder = createServer((req, res) => {
      const kind = req.headers['x-prerender-revalidate'] === 'push-test-bypass' ? 'purge' : 'warm'
      recorded.push(`${kind} ${req.url}`)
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
        NUXT_DOCS_BYPASS_TOKEN: 'push-test-bypass',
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

  it('refuses a push signed with another secret, and purges nothing', async () => {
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

  it('moves to a commit changing one page, and purges that page and the global indexes', async () => {
    const second = commit('edit configuration', (files) => {
      files[CONFIGURATION] += '\nPushed without a build.\n'
    })

    expect(await push([CONFIGURATION])).toEqual([...pagePurges('/getting-started/configuration'), ...GLOBALS, ...warm(second)].sort())
    expect(await head()).toBe(second)
    expect(await page('/getting-started/configuration')).toContain('Pushed without a build.')
    // Production search loads the new commit's index, which needs no pull request access on the token.
    expect((await fetch(`${baseURL}/api/content/blob/${second}/manifest.json`)).status).toBe(200)
  })

  it('purges every page when a title changes', async () => {
    const third = commit('rename installation', (files) => {
      files[INSTALLATION] = files[INSTALLATION]!.replace(/^title: .*$/m, 'title: Setting up')
    })

    expect(await push([INSTALLATION])).toEqual([
      ...[
        '/',
        '/concepts/architecture',
        '/concepts/versioned-previews',
        '/deployment/pr-preview-comments',
        '/deployment/vercel',
        '/getting-started/configuration',
        '/getting-started/installation',
        '/getting-started/introduction',
        '/page',
        '/pages/test',
        '/writing/components',
        '/writing/landing-page',
        '/writing/markdown',
        '/writing/navigation',
        '/writing/pages',
      ].flatMap(pagePurges),
      ...GLOBALS,
      ...warm(third),
    ].sort())
    expect(await head()).toBe(third)
    expect(await page('/getting-started/configuration')).toContain('Setting up')
  })

  it('stops serving a deleted page, and purges it', async () => {
    commit('delete a page', (files) => {
      delete files['playground/content/pages/test.md']
    })

    expect(await push([], ['playground/content/pages/test.md'])).toEqual(expect.arrayContaining(pagePurges('/pages/test')))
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
