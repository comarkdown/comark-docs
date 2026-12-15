import { describe, expect, it } from 'vitest'
import {
  findBreadcrumb,
  findNavigationLayout,
  findPageHeadline,
  findSurroundLinks,
  isNavGroupActive,
  segmentOf,
} from '../app/utils/navigation'
import type { NavigationItem } from 'comark-content'

const nav = [
  {
    title: 'Getting started',
    path: '/getting-started',
    page: false,
    children: [
      { title: 'Introduction', path: '/getting-started/introduction', description: 'Start here' },
      { title: 'Installation', path: '/getting-started/installation' },
    ],
  },
  {
    title: 'Concepts',
    path: '/concepts',
    page: false,
    children: [{ title: 'Architecture', path: '/concepts/architecture' }],
  },
] as unknown as NavigationItem[]

// A directory `index.md`: comark-content emits it as the section node *and* as its own first child.
const navWithIndex = [
  {
    title: 'Getting started',
    path: '/getting-started',
    children: [
      { title: 'Getting started', path: '/getting-started', description: 'Overview' },
      { title: 'Installation', path: '/getting-started/installation' },
    ],
  },
  { title: 'Concepts', path: '/concepts', page: false, children: [{ title: 'Architecture', path: '/concepts/architecture' }] },
] as unknown as NavigationItem[]

describe('findPageHeadline', () => {
  it('returns the section title a page sits under', () => {
    expect(findPageHeadline(nav, '/getting-started/installation')).toBe('Getting started')
    expect(findPageHeadline(nav, '/concepts/architecture')).toBe('Concepts')
  })

  it('returns undefined for unknown or missing input', () => {
    expect(findPageHeadline(nav, '/nope')).toBeUndefined()
    expect(findPageHeadline(nav, undefined)).toBeUndefined()
    expect(findPageHeadline([], '/a')).toBeUndefined()
    expect(findPageHeadline(null, '/a')).toBeUndefined()
  })
})

describe('findBreadcrumb', () => {
  it('returns the trail including the page itself', () => {
    expect(findBreadcrumb(nav, '/getting-started/introduction')).toEqual([
      { title: 'Getting started', path: undefined },
      { title: 'Introduction', path: '/getting-started/introduction' },
    ])
  })

  it('omits the path of non-page section nodes so they render unlinked', () => {
    const trail = findBreadcrumb(nav, '/concepts/architecture')
    expect(trail[0]).toEqual({ title: 'Concepts', path: undefined })
  })

  it('lists a directory index page once, not twice', () => {
    expect(findBreadcrumb(navWithIndex, '/getting-started')).toEqual([
      { title: 'Getting started', path: '/getting-started' },
    ])
    expect(findBreadcrumb(navWithIndex, '/getting-started/installation')).toEqual([
      { title: 'Getting started', path: '/getting-started' },
      { title: 'Installation', path: '/getting-started/installation' },
    ])
  })

  it('returns empty when the page is not in the tree', () => {
    expect(findBreadcrumb(nav, '/nope')).toEqual([])
    expect(findBreadcrumb(nav, undefined)).toEqual([])
  })
})

describe('findNavigationLayout', () => {
  const navigation = [
    {
      title: 'Examples',
      path: '/examples',
      page: false,
      layout: 'page',
      children: [
        { title: 'Overview', path: '/examples/overview' },
        {
          title: 'API',
          path: '/examples/api',
          page: false,
          layout: 'docs',
          children: [{ title: 'Reference', path: '/examples/api/reference' }],
        },
      ],
    },
    { title: 'Examples extended', path: '/examples-extended', layout: 'docs' },
  ] as unknown as NavigationItem[]

  it('inherits a directory layout for its pages, including hidden pages', () => {
    expect(findNavigationLayout(navigation, '/examples/overview')).toBe('page')
    expect(findNavigationLayout(navigation, '/examples/hidden')).toBe('page')
  })

  it('lets a nested directory override an inherited layout', () => {
    expect(findNavigationLayout(navigation, '/examples/api/reference')).toBe('docs')
  })

  it('does not inherit a layout from a partial path segment match', () => {
    expect(findNavigationLayout(navigation, '/examples-extended/page')).toBeUndefined()
  })

  it('supports navigation paths prefixed for pull request previews', () => {
    const previewNavigation = [{
      title: 'Examples',
      path: '/pull/docs/12/examples',
      page: false,
      layout: 'page',
      children: [{ title: 'Overview', path: '/pull/docs/12/examples/overview' }],
    }] as unknown as NavigationItem[]

    expect(findNavigationLayout(previewNavigation, '/pull/docs/12/examples/overview')).toBe('page')
  })

  it('returns undefined without a matching supported layout', () => {
    expect(findNavigationLayout(navigation, '/unknown')).toBeUndefined()
    expect(findNavigationLayout(
      [{ title: 'Custom', path: '/custom', layout: 'custom' }] as unknown as NavigationItem[],
      '/custom'
    )).toBeUndefined()
  })

  it('returns undefined for the landing page or without enough navigation context', () => {
    expect(findNavigationLayout(navigation, '/')).toBeUndefined()
    expect(findNavigationLayout([], '/examples')).toBeUndefined()
    expect(findNavigationLayout(null, undefined)).toBeUndefined()
  })
})

describe('findSurroundLinks', () => {
  it('returns the flattened previous and next pages', () => {
    expect(findSurroundLinks(nav, '/getting-started/installation')).toEqual([
      { title: 'Introduction', description: 'Start here', path: '/getting-started/introduction' },
      { title: 'Architecture', description: undefined, path: '/concepts/architecture' },
    ])
  })

  it('crosses section boundaries', () => {
    const [previous] = findSurroundLinks(nav, '/concepts/architecture')
    expect(previous?.path).toBe('/getting-started/installation')
  })

  it('returns null at each end', () => {
    expect(findSurroundLinks(nav, '/getting-started/introduction')[0]).toBeNull()
    expect(findSurroundLinks(nav, '/concepts/architecture')[1]).toBeNull()
  })

  it('counts a directory index page once, not as both section and child', () => {
    expect(findSurroundLinks(navWithIndex, '/getting-started')).toEqual([
      null,
      { title: 'Installation', description: undefined, path: '/getting-started/installation' },
    ])
  })

  it('links back to the index page from its first child', () => {
    const [previous] = findSurroundLinks(navWithIndex, '/getting-started/installation')
    expect(previous).toEqual({ title: 'Getting started', description: 'Overview', path: '/getting-started' })
  })

  it('returns empty for unknown or missing input', () => {
    expect(findSurroundLinks(nav, '/nope')).toEqual([])
    expect(findSurroundLinks(nav, undefined)).toEqual([])
    expect(findSurroundLinks(null, '/a')).toEqual([])
  })
})

describe('segmentOf', () => {
  it('returns the first path segment', () => {
    expect(segmentOf('/getting-started/installation', '')).toBe('getting-started')
    expect(segmentOf('/', '')).toBe('')
  })

  it('ignores the version base', () => {
    expect(segmentOf('/pull/docs/12/syntax/markdown', '/pull/docs/12')).toBe('syntax')
    expect(segmentOf('/pull/docs/12', '/pull/docs/12')).toBe('')
  })
})

describe('isNavGroupActive', () => {
  it('marks a sections tab active on any of its sections', () => {
    const group = { sections: ['getting-started', 'syntax'] }
    expect(isNavGroupActive(group, '/syntax/markdown', '')).toBe(true)
    expect(isNavGroupActive(group, '/plugins', '')).toBe(false)
  })

  it('keeps the sections for a tab that links elsewhere and is active under its target too', () => {
    const group = { to: '/guide', sections: ['getting-started', 'syntax'] }
    expect(isNavGroupActive(group, '/getting-started/introduction', '')).toBe(true)
    expect(isNavGroupActive(group, '/guide', '')).toBe(true)
    expect(isNavGroupActive(group, '/plugins', '')).toBe(false)
  })

  it('lets activePath decide for a sections tab outside its sections', () => {
    const group = { to: '/guide', sections: ['syntax'], activePath: '/handbook' }
    expect(isNavGroupActive(group, '/syntax/markdown', '')).toBe(true)
    expect(isNavGroupActive(group, '/handbook/intro', '')).toBe(true)
    expect(isNavGroupActive(group, '/guide', '')).toBe(false)
    expect(isNavGroupActive({ sections: ['syntax'], activePath: '/handbook' }, '/handbook/intro', '')).toBe(true)
  })

  it('marks a manual tab active under its link or activePath', () => {
    expect(isNavGroupActive({ to: '/play' }, '/play', '')).toBe(true)
    expect(isNavGroupActive({ to: '/play' }, '/play/booking', '')).toBe(true)
    expect(isNavGroupActive({ to: '/play?example=basic', activePath: '/play' }, '/play', '')).toBe(true)
    expect(isNavGroupActive({ to: '/play?example=basic' }, '/play', '')).toBe(true)
    expect(isNavGroupActive({ to: '/play#demo' }, '/play/booking', '')).toBe(true)
    expect(isNavGroupActive({ to: '/play' }, '/syntax', '')).toBe(false)
  })

  it('respects the version base', () => {
    expect(isNavGroupActive({ sections: ['syntax'] }, '/pull/docs/12/syntax/markdown', '/pull/docs/12')).toBe(true)
    expect(isNavGroupActive({ to: '/play' }, '/pull/docs/12/play', '/pull/docs/12')).toBe(true)
  })
})
