/**
 * Contract test against the installed `comark-content`.
 *
 * Every other test here imports a pure function and never touches the package,
 * which is how comark-content#77's `metaOnly` -> `partial` rename went unnoticed.
 * This exercises the surface the layer depends on.
 */
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { comarkContent, DEFAULT_CONTENT_NAME, readArtifact } from 'comark-content'
import fsSource from 'comark-content/sources/fs'
import forgeSource from 'comark-content/sources/forge'
import { createContentClient } from 'comark-content/client'
import memoryDriver from 'unstorage/drivers/memory'

const fixture = fileURLToPath(new URL('./fixtures/content-contract', import.meta.url))

/** A full init, so the snapshot holds every body. */
const full = { partial: false }

function createFixtureContent() {
  return comarkContent({
    source: fsSource(fixture),
    cache: { driver: memoryDriver() },
  })
}

describe('comark-content contract', () => {
  it('exposes every entrypoint the layer imports', () => {
    for (const entry of [
      comarkContent,
      readArtifact,
      fsSource,
      forgeSource,
      createContentClient,
    ]) {
      expect(typeof entry).toBe('function')
    }
  })

  it('builds a manifest from a source on a bare init', async () => {
    const content = createFixtureContent()
    await content.init()

    // `manifest` is an async method returning saveable data, not a live property.
    const manifest = await content.manifest()
    expect(Object.keys(manifest.items)).toHaveLength(1)
    expect(manifest.items['/']?.data?.title).toBe('Contract fixture')
  })

  it('serves the manifest and snapshot artifacts through content.handler', async () => {
    const content = createFixtureContent()
    await content.init(full)

    // The per-commit paths the search worker loads, and `modules/config/` declares ISR rules for.
    for (const path of ['manifest.json', `snapshot/${DEFAULT_CONTENT_NAME}.json`]) {
      const response = await content.handler(new Request(`http://localhost/api/content/${path}`))
      expect(response.status, path).toBe(200)
      const artifact = await response.json()
      expect(Object.keys(artifact), path).toContain('checksum')
      expect(Object.keys(await readArtifact(artifact)).length, path).toBeGreaterThan(0)
    }
  })
})
