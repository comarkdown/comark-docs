// Outside a Nuxt build, `nuxt/server`'s `useRuntimeConfig()` is empty: it returns the shape `modules/config/` seeds instead.
// `refCacheDriver` is a Nitro auto-import, provided by hand.
import memoryDriver from 'unstorage/drivers/memory'
import { vi } from 'vitest'

export interface TestRuntimeConfig {
  docs: {
    contentDir: string
    contentPath: string
    repoRoot: string
    github: { owner: string; repo: string; branch: string }
  }
}

const defaults: TestRuntimeConfig = {
  docs: {
    contentDir: 'content',
    contentPath: '/repo/content',
    repoRoot: '/repo',
    github: { owner: 'comarkdown', repo: 'comark-docs', branch: 'main' },
  },
}

let runtimeConfig: TestRuntimeConfig = structuredClone(defaults)

/** Override the runtime config for the current test. Reset with `resetRuntimeConfig`. */
export function setRuntimeConfig(partial: Partial<TestRuntimeConfig['docs']>) {
  runtimeConfig = { docs: { ...runtimeConfig.docs, ...partial } }
}

export function resetRuntimeConfig() {
  runtimeConfig = structuredClone(defaults)
}

const globals = globalThis as Record<string, unknown>

vi.mock('nuxt/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('nuxt/server')>()),
  useRuntimeConfig: () => runtimeConfig,
}))

globals.refCacheDriver = () => memoryDriver()
