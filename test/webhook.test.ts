import { describe, expect, it } from 'vitest'
import { contentCacheTags } from '../server/utils/webhook'

const PAGE_READS = ['content', 'content:navigation', 'content:source:default', 'content:path:/guide/intro']

describe('contentCacheTags', () => {
  it('tags a page with the tags of its reads', () => {
    expect(contentCacheTags('/guide/intro', PAGE_READS)).toEqual(PAGE_READS)
    expect(contentCacheTags('/guide/intro/_payload.json', PAGE_READS)).toEqual(PAGE_READS)
  })

  // `refreshTags()` returns `content:query` for any change, which the RSS dates and `llms-full.txt` follow.
  it('invalidates the indexes on any change', () => {
    expect(contentCacheTags('/rss.xml', ['content', 'content:navigation'])).toEqual(['content', 'content:navigation', 'content:query'])
    expect(contentCacheTags('/raw/guide/intro.md', ['content', 'content:path:/guide/intro'])).toEqual(['content', 'content:path:/guide/intro'])
  })

  it('falls back to tags any change invalidates past 128 tags', () => {
    const reads = ['content', ...Array.from({ length: 127 }, (_, i) => `content:path:/page-${i}`)]
    expect(contentCacheTags('/guide/intro', reads)).toEqual(reads)
    expect(contentCacheTags('/guide/intro', [...reads, 'content:navigation'])).toEqual(['content', 'content:query'])
    expect(contentCacheTags('/llms-full.txt', reads)).toEqual(['content', 'content:query'])
  })

  it('leaves previews untagged, since production pushes never invalidate them', () => {
    expect(contentCacheTags('/tree/main/guide', PAGE_READS)).toEqual([])
    expect(contentCacheTags('/blob/abc1234/guide/_payload.json', PAGE_READS)).toEqual([])
    expect(contentCacheTags('/pr/1/guide', PAGE_READS)).toEqual([])
    expect(contentCacheTags('/treehouse', PAGE_READS)).toEqual(PAGE_READS)
  })
})
