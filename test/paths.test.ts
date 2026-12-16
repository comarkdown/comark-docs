import { afterEach, describe, expect, it } from 'vitest'
import { resetRuntimeConfig, setRuntimeConfig } from './setup'
import type { ContentListFile } from 'comark-content'
import { changedPages, contentPrefix } from '../server/utils/paths'

afterEach(resetRuntimeConfig)

describe('contentPrefix', () => {
  it('normalises the trailing slash', () => {
    expect(contentPrefix()).toBe('content/')
    setRuntimeConfig({ contentDir: 'docs/content/' })
    expect(contentPrefix()).toBe('docs/content/')
  })
})

describe('changedPages', () => {
  const file = (path: string, stem: string, data: Record<string, unknown> = {}): ContentListFile =>
    ({ path, data, meta: { stem, extension: '.md' } }) as never

  it('maps changed files to pages, reading removed ones from the base', () => {
    const before = [file('/old', 'old', { title: 'Old page' }), file('/intro', '1.intro', { title: 'Intro' })]
    const after = [
      file('/guide', '1.guide/index', { title: 'Guide' }),
      file('/untitled', 'untitled'),
      file('/intro', '2.intro', { title: 'Intro' }),
      { path: '/guide/.navigation', data: {}, meta: { stem: '1.guide/.navigation', extension: '.yml' } } as never,
    ]
    const files = [
      { path: 'content/1.guide/index.md', removed: false },
      { path: 'content/untitled.md', removed: false },
      { path: 'content/old.md', removed: true },
      // A rename that keeps the URL is one live page.
      { path: 'content/2.intro.md', removed: false },
      { path: 'content/1.intro.md', removed: true },
      { path: 'content/1.guide/.navigation.yml', removed: false },
      { path: 'README.md', removed: false },
    ]
    expect(changedPages(files, before, after)).toEqual([
      { title: 'Guide', path: '/guide', removed: false },
      { title: '/untitled', path: '/untitled', removed: false },
      { title: 'Old page', path: '/old', removed: true },
      { title: 'Intro', path: '/intro', removed: false },
    ])
  })
})
