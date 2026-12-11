import { describe, expect, it } from 'vitest'
import { baseURL, fetchPath, fetchWithFailure, INTRO_PAGE, NOT_FOUND_SLUG, request, SITE_URL } from './utils'

/** Absolute URLs point at the production site: keep the path and query only. */
function toPath(url: string): string {
  // Resolved against `baseURL` so a relative `<loc>` fails its own test, not the file import.
  const { pathname, search } = new URL(url.replaceAll('&amp;', '&'), baseURL)
  return pathname + search
}

// The sitemap lists every content page plus the Vue pages, so a new page is covered without touching this file.
const sitemap = await fetchPath('/sitemap.xml').then((res) => res.text())
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]!)
const pages = locs.map(toPath)

describe('pages', () => {
  it('lists the landing page and the docs', () => {
    expect(pages).toContain('/')
    expect(pages.length).toBeGreaterThan(5)
  })

  // The sitemap protocol requires absolute URLs, on the canonical origin rather than the serving host.
  // The link and the dates are built from the page's file name, extension included.
  it('links each page to its file on GitHub', async () => {
    const html = await fetchPath(INTRO_PAGE.path).then((res) => res.text())
    expect(html).toMatch(/\/edit\/[^"]+\/playground\/content\/1\.getting-started\/1\.introduction\.md"/)
  })

  // The payload URL carries no build ID, so the tag must: a code-only deploy can change what a payload holds.
  it('tags a payload with the build and the content commit it serves', async () => {
    const { id } = await fetchPath('/_nuxt/builds/latest.json').then((res) => res.json() as Promise<{ id: string }>)
    const { ref: sha } = await fetchPath('/__nuxt_content/head/default.json').then((res) => res.json() as Promise<{ ref: string }>)
    const response = await fetchPath(`${INTRO_PAGE.path}/_payload.json`)
    expect(response.headers.get('etag')).toBe(`W/"${id}-${sha}"`)
  })

  it('lists absolute URLs on the site origin', () => {
    const offsite = locs.filter((loc) => !loc.startsWith(`${SITE_URL}/`))
    expect(offsite).toEqual([])
  })

  // `accept` is explicit: a bare `*/*` gets the JSON error, or the markdown 404 meant for agents.
  it.each([
    [`/${NOT_FOUND_SLUG}`, 'text/html'],
    [`/getting-started/${NOT_FOUND_SLUG}`, 'text/html'],
    [`/raw/${NOT_FOUND_SLUG}.md`, 'text/markdown'],
    ['/getting-started/.navigation', 'text/html'],
    ['/raw/getting-started/.navigation.md', 'text/markdown'],
  ])('%s returns a %s 404', async (path, type) => {
    const response = await fetchPath(path, { accept: type })
    expect(response.status).toBe(404)
    expect(response.headers.get('content-type')).toContain(type)
  })

  it.each(pages)('%s renders, OG image included', async (path) => {
    const { response, failure } = await fetchWithFailure(path)
    expect(response.status, failure).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/html')

    const ogImage = (await response.text()).match(/<meta property="og:image" content="([^"]+)"/)?.[1]
    if (ogImage) {
      const og = await fetchWithFailure(toPath(ogImage))
      expect(og.response.status, og.failure).toBe(200)
      expect(og.response.headers.get('content-type')).toBe('image/png')
    }
  })
})

describe('agent routes', () => {
  it.each([
    '/raw/index.md',
    `/raw${INTRO_PAGE.path}.md`,
    '/llms.txt',
    '/llms-full.txt',
    '/sitemap.md',
    '/rss.xml',
    '/openapi.json',
    '/robots.txt',
  ])('%s responds', async (path) => {
    const { response, failure } = await fetchWithFailure(path)
    expect(response.status, failure).toBe(200)
  })

  it('dates every page of the RSS feed from git', async () => {
    const rss = await fetchPath('/rss.xml').then((res) => res.text())
    const items = rss.match(/<item>[\s\S]*?<\/item>/g) ?? []
    expect(items.length).toBeGreaterThan(5)
    expect(items.filter((item) => !item.includes('<pubDate>'))).toEqual([])
  })

  // Cached routes answer with a redirect to the `/raw` twin rather than a rewrite.
  it('negotiates markdown on a page URL', async () => {
    const { response, failure } = await fetchWithFailure(INTRO_PAGE.path, { accept: 'text/markdown' })
    expect(response.status, failure).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/markdown')
  })
})

describe('search for agents', () => {
  const ANCHOR = `${SITE_URL}/concepts/versioned-previews#`

  it.each([
    ['GET', '/.well-known/search?q=versioned+previews', {}],
    ['QUERY with a text body', '/.well-known/search', { method: 'QUERY', body: 'versioned previews' }],
    [
      'QUERY with a JSON body',
      '/.well-known/search',
      { method: 'QUERY', headers: { 'content-type': 'Application/JSON; charset=utf-8' }, body: '{"q":"versioned previews"}' },
    ],
  ])('%s returns ranked sections as markdown', async (_, path, init) => {
    const response = await request(path, init)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/markdown')
    const text = await response.text()
    expect(text).toMatch(/^# Search results for: "versioned previews"/)
    expect(text).toContain(`URL: ${ANCHOR}`)
  })

  it('separates table cells and list items', async () => {
    const text = await request('/.well-known/search?q=versioned+previews').then((res) => res.text())
    expect(text).toContain('Mode URL pattern Content Branch /tree/:branch/<page>')
    expect(text).toContain("this keeps version-history links working). A pull request")
  })

  it('rejects a missing query, other methods, and oversized bodies', async () => {
    expect((await request('/.well-known/search')).status).toBe(400)
    const post = await request('/.well-known/search?q=previews', { method: 'POST' })
    expect(post.status).toBe(405)
    expect(post.headers.get('allow')).toBe('GET, QUERY')
    const large = await request('/.well-known/search', { method: 'QUERY', body: 'previews '.repeat(2000) })
    expect(large.status).toBe(413)
  })

  it('is advertised on every page', async () => {
    const html = await fetchPath(INTRO_PAGE.path).then((res) => res.text())
    expect(html).toContain(`<meta name="agent:endpoint" content="${SITE_URL}/.well-known/search?q={query}">`)
  })
})

describe('icons', () => {
  // The icon of `md` code blocks is the layer's own SVG, not an Iconify collection. @nuxt/icon caches the
  // JSON error of a missing icon and then answers 200 with it, so the body is what shows it is served.
  it('serves the comark logo from the server bundle', async () => {
    const response = await fetchPath('/api/_nuxt_icon/comark.json?icons=logo')
    const collection = await response.json() as { icons?: Record<string, { body: string }> }
    expect(collection.icons?.logo?.body).toContain('<path')
  })
})
