// Loaded with `node --import` before the built server: answers GitHub from the repository in `GITHUB_MOCK_STATE`.
// The state file is read on every request, so a test pushes a commit by rewriting it.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

/**
 * A commit with `pull` is the head of that pull request, on top of the branch commits before it.
 * @typedef {{ sha: string, message: string, files: Record<string, string>, pull?: number }} MockCommit
 * @typedef {{ number: number, sha: string, fork?: boolean, labels?: string[] }} MockPull
 * @typedef {{ repo: string, branch: string, commits: MockCommit[], pulls?: MockPull[] }} MockState
 */

const statePath = process.env.GITHUB_MOCK_STATE
if (!statePath) throw new Error('github-mock: set GITHUB_MOCK_STATE to the state file')

const realFetch = globalThis.fetch

/** @returns {MockState} The repository, as the test last wrote it. */
const readState = () => JSON.parse(readFileSync(statePath, 'utf8'))

const blobSha = (text) => {
  const body = Buffer.from(text)
  return createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex')
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const notFound = () => json({ message: 'Not Found' }, 404)

/** Commits reachable from `ref`, newest first. */
function history(state, ref) {
  const branch = state.commits.filter((commit) => !commit.pull)
  if (ref === state.branch || ref === `refs/heads/${state.branch}` || ref === 'HEAD') return branch.reverse()
  const index = state.commits.findIndex((commit) => commit.sha === ref || (ref.length >= 7 && commit.sha.startsWith(ref)))
  if (index === -1) return undefined
  const target = state.commits[index]
  return state.commits.slice(0, index + 1).filter((commit) => !commit.pull || commit === target).reverse()
}

const under = (file, path) => !path || file === path || file.startsWith(`${path}/`)

/** Whether `commit` changed a file at or under `path`, compared with its parent. */
function touches(commit, parent, path) {
  const files = new Set([...Object.keys(commit.files), ...Object.keys(parent?.files ?? {})])
  return [...files].some((file) => under(file, path) && commit.files[file] !== parent?.files[file])
}

const apiCommit = (commit) => ({
  sha: commit.sha,
  commit: { message: commit.message, author: { name: 'Mock', date: '2026-01-01T00:00:00Z' } },
  author: { login: 'mock' },
})

function tree(commit, path) {
  const prefix = path ? `${path}/` : ''
  const entries = Object.entries(commit.files)
    .filter(([file]) => under(file, path))
    .map(([file, text]) => ({ path: file.slice(prefix.length), mode: '100644', type: 'blob', sha: blobSha(text), size: Buffer.byteLength(text) }))
  const dirs = new Set(entries.flatMap(({ path }) => path.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))))
  return {
    sha: createHash('sha1').update(JSON.stringify(entries)).digest('hex'),
    truncated: false,
    tree: [...[...dirs].map((dir) => ({ path: dir, mode: '040000', type: 'tree', sha: blobSha(dir) })), ...entries],
  }
}

function answer(url) {
  const state = readState()
  const [owner, name] = state.repo.split('/')

  if (url.hostname === 'raw.githubusercontent.com') {
    const [, o, r, ref, ...rest] = decodeURIComponent(url.pathname).split('/')
    if (o !== owner || r !== name) return notFound()
    const text = history(state, ref)?.[0]?.files[rest.join('/')]
    return text === undefined ? notFound() : new Response(text)
  }

  const prefix = `/repos/${owner}/${name}`
  if (url.hostname !== 'api.github.com') return undefined
  if (!url.pathname.startsWith(`${prefix}/`)) return notFound()
  const route = decodeURIComponent(url.pathname.slice(prefix.length))
  let match

  if (route === '/commits') {
    const commits = history(state, url.searchParams.get('sha') || state.branch)
    if (!commits) return notFound()
    const path = (url.searchParams.get('path') ?? '').replace(/^\/+|\/+$/g, '')
    const touching = commits.filter((commit, i) => touches(commit, commits[i + 1], path))
    return json(touching.slice(0, Number(url.searchParams.get('per_page') ?? 30)).map(apiCommit))
  }

  // The token the docs ask for reads contents only, so GitHub refuses the pull requests of a commit.
  if (/^\/commits\/[^/]+\/pulls$/.test(route)) return json({ message: 'Resource not accessible by personal access token' }, 403)

  if ((match = route.match(/^\/commits\/([^/]+)$/))) {
    const commit = history(state, match[1])?.[0]
    return commit ? json(apiCommit(commit)) : json({ message: 'No commit found' }, 422)
  }

  if ((match = route.match(/^\/compare\/([^.]+(?:\.[^.]+)*)\.\.\.([^.]+)$/))) {
    const base = history(state, match[1])
    const head = history(state, match[2])?.[0]
    if (!base || !head) return notFound()
    return json({ status: base[0].sha === head.sha ? 'identical' : base.some((c) => c.sha === head.sha) ? 'behind' : 'diverged' })
  }

  if ((match = route.match(/^\/git\/trees\/(.+)$/))) {
    const [ref, path = ''] = match[1].split(':')
    const commit = history(state, ref)?.[0]
    return commit ? json(tree(commit, path.replace(/^\/+|\/+$/g, ''))) : notFound()
  }

  if ((match = route.match(/^\/contents\/(.+)$/))) {
    const commit = history(state, url.searchParams.get('ref') || state.branch)?.[0]
    const text = commit?.files[match[1]]
    if (text === undefined) return notFound()
    return json({ type: 'file', path: match[1], sha: blobSha(text), encoding: 'base64', content: Buffer.from(text).toString('base64') })
  }

  if ((match = route.match(/^\/pulls\/(\d+)$/))) {
    const pull = state.pulls?.find((pull) => pull.number === Number(match[1]))
    if (!pull) return notFound()
    return json({
      number: pull.number,
      head: { sha: pull.sha, repo: { full_name: pull.fork ? `fork/${name}` : state.repo } },
      labels: (pull.labels ?? []).map((label) => ({ name: label })),
    })
  }

  if (route === '' || route === '/') return json({ full_name: state.repo, default_branch: state.branch })

  console.error(`[github-mock] unhandled ${url.href}`)
  return notFound()
}

globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (process.env.GITHUB_MOCK_LOG) console.error(`[github-mock] ${url.href}`)
  return answer(url) ?? realFetch(input, init)
}
