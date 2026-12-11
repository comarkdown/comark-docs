# Cold page request

First visitor to a page after deploy or ISR cache expiry.

```mermaid
sequenceDiagram
  participant Browser
  participant Edge as Edge ISR
  participant SSR as Lambda SSR
  participant ContentRoute as /__nuxt_content/**
  participant Cache as Runtime Cache (content:<parser version>)
  participant GH as GitHub
  participant Content as content (follows the branch)

  Browser->>Edge: GET /docs/foo
  Edge-->>SSR: cache miss → render

  SSR->>ContentRoute: $fetch (navigation)
  ContentRoute->>Content: content.navigation()
  Content->>Cache: read the shared head (at most once a second per server)
  alt head younger than ttl (1h on production, 10 min elsewhere)
    Cache-->>Content: content sha
  else missing or older
    Content->>GH: commits?sha=<branch>&path=<contentDir> (lastCommit)
    GH-->>Content: latest content sha
    Content->>Cache: store the head
  end
  Content->>GH: list the tree at <content-sha>, read only files the build snapshot lacks
  ContentRoute-->>SSR: nav tree

  SSR->>ContentRoute: $fetch (page)
  ContentRoute->>Content: content.get() (same head → same commit)
  Content->>GH: fetch + parse 1 page (at <content-sha>), unless cached
  ContentRoute-->>SSR: parsed page

  SSR-->>Edge: HTML
  Edge-->>Browser: HTML (cached for next visitor)
```

**Cost:** the commit served, the shared head, is read from the Runtime Cache, so every server serves the same one. GitHub
is asked for the commit only when the head is missing or older than `checkEvery`. The build snapshot, stamped with the commit the
build resolved, supplies every body whose source hash didn't change. All reads are pinned to the immutable
`<content-sha>`, and code-only commits don't move it.

comark-content owns this path: `server/content.ts` gives the `forge()` source `ref: lastCommit(branch, { checkEvery })`
and passes the cache driver.

Vercel's Runtime Cache is regional (see the note on `refCacheDriver()` in `server/utils/cache.ts`), and every
preview deployment shares one cache. This project runs in one region, so the webhook reaches every server.
Additional regions would follow within `checkEvery`.

`/tree/:branch`, `/pr/:number`, and preview authorization decisions use their own pointers in the ref cache,
with a 600-second TTL. A ref that doesn't resolve is cached too, for 600 seconds, but **only** when the caller
asks for it (`resolveContentSha(ref, contentDir, { cacheMisses: true })`). The public `/tree/:branch` route
does, so a nonexistent branch can't be replayed into one GitHub API call per request.

**On a content push**, `server/api/revalidate.post.ts` calls `content.refresh()`. It asks GitHub for
the last content commit, stores it, and returns the pages that changed. The webhook then invalidates their cache tags,
which Nuxt Content puts on every response that read them (`content.cacheTags`), and every page's when the navigation changed. The next request for an
invalidated page is served stale while it re-renders in the background. If the webhook fails, production follows within one hour.

Parsed manifests and bodies live under a namespace named after Nuxt's build ID. Vercel Runtime Cache
persists across deployments within an environment, so each build gets its own: a new build may parse
differently (plugins, their options, comark upgrades) and must not read what an older build stored. Content
pushes don't redeploy, so a namespace lasts until the next code change.

**Client-side navigation** fetches `_payload.json` alongside the page, and Vercel's ISR default
(`max-age=0, must-revalidate`) means the browser revalidates it on every navigation rather than
trusting a stale copy for minutes — the webhook invalidation above shows up there once the page re-renders.
For prod pages, `server/middleware/payload-etag.ts` sets a weak `etag` from the build ID and the commit
`content.manifest()` reports (`W/"<buildId>-<sha>"`), so a deploy changes the tag even when the content doesn't.
Revalidation is then a cheap conditional request answered `304` from the edge's ISR entry, not a full re-download. Preview payloads (`/tree/**`, `/blob/**`, `/pr/**`) skip this — they render from
their own pinned instance rather than the prod head, and they're low-traffic and `noindex`, so a
full re-download on every nav there is an acceptable trade against resolving a second SHA per
request.
