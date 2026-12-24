---
name: preview-versions
description: >
  Preview documentation as a pull request changes it, without changing
  production. Use when debugging content on /pull/:repo/:number, or explaining
  how ISR and GitHub-pinned content work.
---

# Preview versions

Content is served at request time. Production is pinned to a commit SHA; a pull request can be previewed at its own URL.

| Mode | URL | Content |
| --- | --- | --- |
| prod | `/getting-started/introduction` | pinned production SHA |
| pull | `/pull/<repo>/<number>/getting-started/introduction` | the PR's head commit (follows new pushes) |

Pull request previews are authorized: same-repo PRs always, fork PRs only with the `preview:enabled` label. Unauthorized PRs answer 404.

Raw markdown mirrors exist at `/raw/**` for production pages only — preview pages serve HTML.

Two cache tiers: ISR-cached page HTML at the edge, and a per-parser-version, per-content-SHA runtime cache for parsed Markdown bodies. A GitHub push to the production branch hits `/api/revalidate` and purges ISR.

Read more: [Architecture](/concepts/architecture), [Pull request previews](/concepts/versioned-previews).
