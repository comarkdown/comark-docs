import { describe, expect, it } from 'vitest'
import { parseGitRemote } from '../utils/git'

describe('parseGitRemote', () => {
  it('parses SSH remotes', () => {
    expect(parseGitRemote('git@github.com:comarkdown/comark-docs.git')).toEqual({
      owner: 'comarkdown',
      name: 'comark-docs',
      url: 'https://github.com/comarkdown/comark-docs',
    })
  })

  it('parses HTTPS remotes, with and without .git', () => {
    expect(parseGitRemote('https://github.com/comarkdown/comark-docs.git')?.name).toBe('comark-docs')
    expect(parseGitRemote('https://github.com/comarkdown/comark-docs')?.name).toBe('comark-docs')
  })

  it('keeps a non-GitHub host', () => {
    expect(parseGitRemote('git@gitlab.com:group/project.git')?.url).toBe('https://gitlab.com/group/project')
  })

  it('trims surrounding whitespace from git output', () => {
    expect(parseGitRemote('  git@github.com:o/n.git\n')?.owner).toBe('o')
  })

  it('returns undefined for anything unrecognised', () => {
    expect(parseGitRemote('')).toBeUndefined()
    expect(parseGitRemote('not-a-remote')).toBeUndefined()
    expect(parseGitRemote('/local/path/repo')).toBeUndefined()
  })
})
