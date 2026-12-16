import { createNuxtContent } from '@nuxt/content/server'
import markdown from 'comark-content/plugins/markdown'
import yaml from 'comark-content/plugins/yaml'
import tracingOtel from 'comark-content/plugins/tracing/otel'
import fs from 'comark-content/sources/fs'
import forge, { lastCommit } from 'comark-content/sources/forge'
import linkify from 'comark/plugins/linkify'
import html from 'comark/plugins/html'
import components from 'comark/plugins/components'
import attributes from 'comark/plugins/attributes'
import alert from 'comark/plugins/alert'
import taskList from 'comark/plugins/task-list'
import emoji from 'comark/plugins/emoji'
import mermaid from '@comark/plugin-beautiful-mermaid'
import security from 'comark/plugins/security'
import toc from 'comark/plugins/toc'
import { github } from 'forges/github'
import highlighter from '#comark-docs/highlighter'
import { contentCacheDriver } from './utils/cache'
import { gitLocalSource } from './utils/local'
import { contentTracer } from './utils/tracer'
import type { BuildContent } from '../shared/types/build-content'

// This file also runs at build, outside Nitro, so it reads `process.env` where server code reads `useRuntimeConfig()`.
const build: BuildContent = JSON.parse(process.env.COMARK_DOCS_CONTENT!)
const env = process.env
const token = env.NUXT_DOCS_GITHUB_TOKEN || env.GITHUB_TOKEN
const contentDir = env.NUXT_DOCS_CONTENT_DIR || build.contentDir
// Content pushes skip redeploys (`vercel.json` `ignoreCommand`), so the branch is read at runtime.
const branch = env.VERCEL_GIT_COMMIT_REF || env.NUXT_DOCS_GITHUB_BRANCH || build.branch || 'main'

/** Frontmatter kept in the manifest, so `list()` and `navigation()` render without reading bodies. */
const LISTING_FIELDS = ['title', 'description', 'navigation', 'icon', 'layout']

const tracer = contentTracer()

export const content = createNuxtContent({
  // Dev reads the working tree, and its previews read the local repository at a commit.
  source: import.meta.dev
    ? { ...fs(build.contentPath), withRef: (ref: string) => gitLocalSource(ref, contentDir) }
    : forge({
        provider: github(token ? { auth: { type: 'token', token } } : {}),
        repo: `${env.NUXT_DOCS_GITHUB_OWNER || build.owner || env.VERCEL_GIT_REPO_OWNER}/${env.NUXT_DOCS_GITHUB_REPO || build.repo || env.VERCEL_GIT_REPO_SLUG}`,
        path: contentDir,
        // Serves the last commit that touched the content directory, so a code-only push moves nothing.
        // The webhook moves production at once, `checkEvery` (seconds) bounds recovery when a delivery fails.
        ref: lastCommit(branch, { checkEvery: (env.VERCEL_ENV === 'production' ? 60 : 10) * 60 }),
      }),
  plugins: [
    markdown({
      comark: {
        // comark-content's markdown plugin installs only `frontmatter` from comark-content 0.8, so list the
        // syntax Comark used to install by default: autolinks, raw HTML, components (`::note`), attributes,
        // GitHub alerts, and task lists. Sites on the layer may rely on any of them.
        plugins: [
          linkify(),
          html(),
          components(),
          attributes(),
          alert(),
          taskList(),
          mermaid({ theme: 'zinc-light', themeDark: 'zinc-dark' }),
          highlighter,
          toc({ depth: 3 }),
          emoji(),
          security({
            blockedTags: ['script', 'iframe', 'embed', 'form', 'base', 'meta', 'link', 'style'],
            allowDataImages: false,
          }),
        ],
      },
      listingFields: LISTING_FIELDS,
    }),
    yaml({ listingFields: LISTING_FIELDS }),
    tracer && tracingOtel({ tracer }),
  ],
  cache: { driver: contentCacheDriver(build.buildId) },
})
