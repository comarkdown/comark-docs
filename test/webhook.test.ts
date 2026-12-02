import { describe, expect, it } from 'vitest'
import { payloadUrlForPage } from '../server/utils/webhook'

describe('payloadUrlForPage', () => {
  it('matches the `_b` query param Nuxt requests (`nuxt/dist/app/composables/payload.js`)', () => {
    expect(payloadUrlForPage('/')).toBe('/_payload.json')
    expect(payloadUrlForPage('/guide/intro')).toBe('/guide/intro/_payload.json')
    expect(payloadUrlForPage('/guide', 'abc123')).toBe('/guide/_payload.json?_b=abc123')
    expect(payloadUrlForPage('/', 'abc123')).toBe('/_payload.json?_b=abc123')
  })
})
