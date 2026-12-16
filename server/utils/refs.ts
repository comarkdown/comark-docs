// Refs reach these from public URLs (`/pull/:repo/:number`, the code explorer) and become a GitHub API ref
// or (in dev) a `git` argv entry, so an unvalidated ref is an outbound call, not just a 404.

/** Longest ref we'll consider. Real branch names are far shorter. */
const MAX_REF_LENGTH = 128

/**
 * A commit SHA: 7–40 hex digits, lowercased so `ABC123` and `abc123` name one commit.
 */
export function parseCommitSha(value: string): string | null {
  const sha = value.trim().toLowerCase()
  return /^[0-9a-f]{7,40}$/.test(sha) ? sha : null
}

/**
 * A branch name: the `git check-ref-format` subset that can't read as a command-line option, a path
 * traversal or a revision expression. Deliberately narrower than git allows.
 */
export function parseBranchName(value: string): string | null {
  const branch = value.trim()
  if (!branch || branch.length > MAX_REF_LENGTH) return null
  if (!/^[\w.][\w./+-]*$/.test(branch)) return null
  if (branch.startsWith('-') || branch.startsWith('.')) return null
  if (branch.includes('..') || branch.includes('@{')) return null
  if (branch.endsWith('/') || branch.endsWith('.lock')) return null
  // GitHub resolves the hidden `pull/<n>/head` refs (and fully-qualified `refs/...`) wherever a branch is
  // accepted, which would let unreviewed fork commits through: PR previews go through `/pull/:repo/:number`.
  if (branch.startsWith('pull/') || branch.startsWith('refs/')) return null
  return branch
}

/** A pull request number: all digits, no leading zero, small enough to stay a safe integer. */
export function parsePullNumber(value: string): number | null {
  const trimmed = value.trim()
  if (!/^[1-9]\d{0,9}$/.test(trimmed)) return null
  return Number(trimmed)
}

/** Either a commit SHA or a branch name — whichever the value looks like. */
export function parseRef(value: string): string | null {
  return parseCommitSha(value) ?? parseBranchName(value)
}

/** A repo-relative directory path (`examples/node`) that can't escape the dir it resolves against. */
export function parseRepoPath(value: string): string | null {
  const path = value.trim().replace(/^\/+|\/+$/g, '')
  if (!path || path.length > 512) return null
  if (path.includes('\\') || path.includes('\0')) return null
  if (path.split('/').some((segment) => segment === '..' || segment === '.')) return null
  return path
}
