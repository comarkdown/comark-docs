import { describe, expect, it } from 'vitest'
import { parsePullNumber } from '../server/utils/refs'

/** `/api/content/pull/:repo/:number` is public: only plausible PR numbers may reach the GitHub API. */
describe('pr number boundary', () => {
  it('accepts plausible PR numbers', () => {
    expect(parsePullNumber('1')).toBe(1)
    expect(parsePullNumber('4823')).toBe(4823)
  })

  it('turns away everything else', () => {
    for (const junk of ['', '0', '007', '-1', '1.5', '1e3', 'abc', '12345678901', '123abc']) {
      expect(parsePullNumber(junk)).toBeNull()
    }
  })
})
