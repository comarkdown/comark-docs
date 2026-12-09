import { describe, expect, it } from 'vitest'
import { payloadUrlForPage } from '../server/utils/webhook'

describe('payloadUrlForPage', () => {
  it('matches the URL Nuxt requests for a cached route (`nuxt/dist/app/composables/payload.js`)', () => {
    expect(payloadUrlForPage('/')).toBe('/_payload.json')
    expect(payloadUrlForPage('/guide/intro')).toBe('/guide/intro/_payload.json')
    expect(payloadUrlForPage('/guide/')).toBe('/guide/_payload.json')
  })
})
