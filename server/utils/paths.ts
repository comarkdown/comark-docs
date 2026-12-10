import { useRuntimeConfig } from 'nuxt/server'

/** Repo-relative content prefix (e.g. `docs/content/`), derived at build time by modules/config/. */
export function contentPrefix(): string {
  return `${useRuntimeConfig().docs.contentDir.replace(/\/$/, '')}/`
}
