import { describe, expect, it } from 'vitest'
import { prefixLink, prefixNavigation, prefixSearchResults, prefixTreeLinks } from '../app/utils/routing'

describe('prefixLink', () => {
  it('prefixes internal links', () => {
    expect(prefixLink('/guide', '/pull/docs/12')).toBe('/pull/docs/12/guide')
  })

  it('leaves external and relative links alone', () => {
    expect(prefixLink('https://example.com', '/pull/docs/12')).toBe('https://example.com')
    expect(prefixLink('#anchor', '/pull/docs/12')).toBe('#anchor')
    expect(prefixLink('relative', '/pull/docs/12')).toBe('relative')
  })

  it('is identity in production, where base is empty', () => {
    expect(prefixLink('/guide', '')).toBe('/guide')
  })
})

describe('prefixTreeLinks', () => {
  it('rewrites to/href on nested nodes', () => {
    const nodes = [['p', {}, ['a', { href: '/guide' }, 'Guide']]]
    expect(prefixTreeLinks(nodes, '/pull/docs/34')).toEqual([
      ['p', {}, ['a', { href: '/pull/docs/34/guide' }, 'Guide']],
    ])
  })

  it('rewrites both attribute names', () => {
    expect(prefixTreeLinks([['ULink', { to: '/a' }]], '/pull/docs/12')).toEqual([['ULink', { to: '/pull/docs/12/a' }]])
  })

  it('leaves external links and non-string values alone', () => {
    const nodes = [
      ['a', { href: 'https://example.com' }],
      ['a', { href: null }],
    ]
    expect(prefixTreeLinks(nodes, '/pull/docs/12')).toEqual(nodes)
  })

  it('returns the same array untouched when base is empty', () => {
    const nodes = [['a', { href: '/guide' }]]
    expect(prefixTreeLinks(nodes, '')).toBe(nodes)
  })

  it('does not mutate the input tree', () => {
    const attrs = { href: '/guide' }
    prefixTreeLinks([['a', attrs]], '/pull/docs/12')
    expect(attrs.href).toBe('/guide')
  })

  it('passes through non-array nodes (text)', () => {
    expect(prefixTreeLinks(['plain text'], '/pull/docs/12')).toEqual(['plain text'])
  })
})

describe('prefixNavigation', () => {
  it('prefixes every path, recursively', () => {
    expect(
      prefixNavigation([{ path: '/guide', children: [{ path: '/guide/intro' }] }], '/pull/docs/12')
    ).toEqual([{ path: '/pull/docs/12/guide', children: [{ path: '/pull/docs/12/guide/intro' }] }])
  })

  it('leaves an empty children array off rather than emitting it', () => {
    expect(prefixNavigation([{ path: '/a', children: [] }], '/pull/docs/12')).toEqual([
      { path: '/pull/docs/12/a', children: [] },
    ])
  })

  it('returns the same array untouched when base is empty', () => {
    const items = [{ path: '/a' }]
    expect(prefixNavigation(items, '')).toBe(items)
  })

  it('does not mutate the input', () => {
    const items = [{ path: '/a', children: [{ path: '/a/b' }] }]
    prefixNavigation(items, '/pull/docs/12')
    expect(items[0]!.path).toBe('/a')
    expect(items[0]!.children![0]!.path).toBe('/a/b')
  })
})

describe('prefixSearchResults', () => {
  it('prefixes result ids to match the prefixed navigation tree', () => {
    expect(prefixSearchResults([{ id: '/guide/navigation' }], '/pull/docs/34')).toEqual([
      { id: '/pull/docs/34/guide/navigation' },
    ])
  })

  it('preserves the section anchor', () => {
    expect(prefixSearchResults([{ id: '/guide/navigation#usage' }], '/pull/docs/34')).toEqual([
      { id: '/pull/docs/34/guide/navigation#usage' },
    ])
  })

  it('returns the same array untouched when base is empty', () => {
    const results = [{ id: '/guide/navigation' }]
    expect(prefixSearchResults(results, '')).toBe(results)
  })

  it('does not mutate the input', () => {
    const results = [{ id: '/guide/navigation' }]
    prefixSearchResults(results, '/pull/docs/12')
    expect(results[0]!.id).toBe('/guide/navigation')
  })
})
