/** A commit that touched a content file, from local `git log` in dev (RSS dates). */
export interface PageCommit {
  sha: string
  shortSha: string
  message: string
  author?: string
  avatarUrl?: string
  date?: string
}
