import { describe, expect, it } from 'vitest'
import { contentCacheTags, contentTag } from '../server/utils/webhook'

describe('contentCacheTags', () => {
  it('gives a page and its payload the same tag', () => {
    expect(contentCacheTags('/guide/intro')).toEqual(['content', 'content:/guide/intro'])
    expect(contentCacheTags('/guide/intro/_payload.json')).toEqual(['content', 'content:/guide/intro'])
    expect(contentCacheTags('/')).toEqual(['content', 'content:/'])
    expect(contentCacheTags('/_payload.json')).toEqual(['content', 'content:/'])
  })

  // Manifest paths keep the letters, request URLs are percent-encoded.
  it('tags a non-ASCII page the same from its path and its request URL', () => {
    expect(contentTag('/guide/café')).toBe('content:/guide/caf%C3%A9')
    expect(contentTag('/guide/caf%C3%A9/_payload.json')).toBe('content:/guide/caf%C3%A9')
  })

  it('leaves previews untagged, since production pushes never invalidate them', () => {
    expect(contentCacheTags('/pull/comark-docs/1/guide')).toEqual([])
    expect(contentCacheTags('/pull/comark-docs/1/guide/_payload.json')).toEqual([])
    expect(contentCacheTags('/pullover')).toEqual(['content', 'content:/pullover'])
  })

  // `refresh().urls.purge` lists the redirect to the served commit, `at/<ref>` never changes once cached.
  it('tags the content redirects, but not the commit routes', () => {
    expect(contentCacheTags('/__nuxt_content/snapshot/default.json')).toEqual(['content', 'content:/__nuxt_content/snapshot/default.json'])
    expect(contentCacheTags(`/__nuxt_content/at/${'a'.repeat(40)}/snapshot/default.json`)).toEqual([])
  })
})
