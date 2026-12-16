import type { ContentClient } from 'comark-content/client'

/** Which serving mode the active route is in. */
export type ContentMode = 'prod' | 'pull'

export interface ActiveContent {
  mode: ContentMode
  /** The PR number in a pull request preview, `undefined` in prod. */
  ref?: string
  /** Vue Router prefix for this version (`/pull/<repo>/<number>`, or `''` in prod). */
  routeBase: string
  /** This mode's `content.handler()` prefix (one `/api/content` namespace below the routeBase) */
  apiBase: string
  /** The path within the content source (with leading slash). */
  path: string
  client: ContentClient<string>
}
