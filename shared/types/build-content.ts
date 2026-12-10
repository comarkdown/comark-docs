/** What `modules/config` finds from git at build, for `server/content.ts`. */
export interface BuildContent {
  owner: string
  repo: string
  branch: string
  /** Relative to the repository root. */
  contentDir: string
  /** Absolute, on the build machine: read in dev only. */
  contentPath: string
  /** Nuxt's build ID: names the content cache namespace. */
  buildId: string
}
