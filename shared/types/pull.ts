/** A page a pull request adds, changes or removes. */
export interface PullPreviewPage {
  title: string
  /** Content path, without the `/pull/:repo/:number` prefix. */
  path: string
  removed: boolean
}

/** Response of `/api/pull/:repo/:number`: what the preview banner shows. */
export interface PullPreviewSummary {
  /** `owner/repo` */
  repo: string
  number: number
  title: string
  url: string
  pages: PullPreviewPage[]
}
