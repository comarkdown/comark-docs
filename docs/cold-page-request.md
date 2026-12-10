# Cold page request

First visitor to a page after deploy or ISR cache expiry.

```mermaid
sequenceDiagram
  participant Browser
  participant Edge as Edge ISR
  participant SSR as Lambda SSR
  participant ContentRoute as /api/content/**
  participant Config as Vercel Global Config
  participant Refs as Shared ref cache (content:refs:v2)
  participant GH as GitHub
  participant Content as shared content

  Browser->>Edge: GET /docs/foo
  Edge-->>SSR: cache miss → render

  SSR->>ContentRoute: $fetch (navigation)
  ContentRoute->>Content: getProdContent()
  Content->>Config: read contentSha (when connected)
  alt pin set
    Config-->>Content: pinned content sha
  else no pin or read failed
    Config-->>Content: undefined
    Content->>Refs: resolveContentSha(targetBranch, contentDir)
    alt cache hit (within 1h fallback TTL)
      Refs-->>Content: cached content sha
    else cache miss
      Refs->>GH: commits?sha=<branch>&path=<contentDir>
      GH-->>Refs: latest content sha
      Refs-->>Content: content sha
    end
  end
  Content->>Content: rebuild if content sha advanced
  Content->>GH: init partial (~36 files, at <content-sha>)
  ContentRoute-->>SSR: nav tree

  SSR->>ContentRoute: $fetch (page)
  ContentRoute->>Content: getProdContent() (recheck pin; same sha → no rebuild)
  Content->>GH: fetch + parse 1 page (at <content-sha>)
  ContentRoute-->>SSR: parsed page

  SSR-->>Edge: HTML
  Edge-->>Browser: HTML (cached for next visitor)
```

**Cost:** with a Global Config pin, a config lookup selects the content SHA. Without a pin, a
shared-cache lookup selects the latest commit touching the content directory. The instance builds
its index from GitHub once per content revision, then parses one page. All reads are pinned to the
immutable `<content-sha>`. Without a Global Config pin, code-only commits do not rebuild the content
instance.

The production branch pointer is shared across *instances* with a one-hour fallback TTL. The push
webhook refreshes it before invalidating ISR, so normal cold starts don't need to resolve the branch
through GitHub. If a webhook delivery or refresh fails, a request resolves the branch again after
the fallback TTL instead of serving the old SHA indefinitely.

Vercel's Runtime Cache is regional (see the note on `refCacheDriver()` in
`server/utils/cache.ts`). This project runs in one region, so the webhook refresh reaches every
instance's shared cache. Additional regions would self-heal when their fallback TTL expires.

Preview deployments, `/tree/:branch`, `/pr/:number`, and preview authorization decisions use a
600-second TTL because production webhooks don't update them. Negative ref lookups use the same TTL,
including for the production branch, so a temporary GitHub 404 cannot remain cached indefinitely.

A ref that doesn't resolve is cached too, for 600 seconds, but **only** when the
caller asks for it (`resolveContentSha(ref, contentDir, { cacheMisses: true })`) — the public
`/tree/:branch` route does, so a nonexistent branch can't be replayed into one
GitHub API call per request. The production branch above deliberately does not:
GitHub answers 404 when a token loses access to a private repo, and caching that
would turn an expired token into a site-wide outage for the window rather than one
failed request.

**On a content push**, `server/api/revalidate.post.ts` forces a fresh `resolveContentSha()` lookup,
which writes the latest branch content SHA into the same shared ref cache before invalidating the
affected pages' cache tags (`server/plugins/cache-tags.ts`). The next request for an invalidated page
is served stale while it re-renders in the background. Without a Global Config pin, that render sees
the new SHA. With a pin, the next render stays on the pinned SHA, while the refreshed branch pointer
is ready if the pin is removed. If the webhook fails, the production pointer refreshes within one
hour.

Parsed manifests and bodies live under a parser-version + content-SHA namespace. Vercel
Runtime Cache persists across deployments within an environment, so unrelated deployments can reuse
immutable content artifacts. `CONTENT_PARSER_VERSION` must be bumped when parser/plugin configuration,
relevant parser dependencies, or cached derived data changes.

**Client-side navigation** fetches `_payload.json` alongside the page, and Vercel's ISR default
(`max-age=0, must-revalidate`) means the browser revalidates it on every navigation rather than
trusting a stale copy for minutes — the webhook invalidation above shows up there once the page
re-renders. For prod pages, `server/middleware/payload-etag.ts` sets a weak `etag` from `resolveProdSha()`,
so revalidation is a cheap conditional request answered `304` from the edge's ISR entry, not a
full re-download. Preview payloads (`/tree/**`, `/blob/**`, `/pr/**`) skip this — they render from
their own pinned instance rather than the prod head, and they're low-traffic and `noindex`, so a
full re-download on every nav there is an acceptable trade against resolving a second SHA per
request.
