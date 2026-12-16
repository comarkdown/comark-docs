#!/usr/bin/env bash
# Packs the layer as a consumer installs it, then builds a fresh copy of test/fixtures/consumer with it.
# - Catches what the workspace hides: a file missing from `files`, a dependency only the workspace provides.
# - `WORKDIR` keeps the app there instead of in a temporary folder.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"

if [ -n "${WORKDIR:-}" ]; then
  work="$WORKDIR"
  if [ -e "$work/app" ]; then
    echo "$work/app already exists, remove it or pick another WORKDIR" >&2
    exit 1
  fi
  mkdir -p "$work"
else
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
fi

echo "› Packing the layer"
pnpm --dir "$root" pack --pack-destination "$work" > /dev/null
tarball="$(ls "$work"/comark-docs-*.tgz)"

# Outside the repo: pnpm would otherwise pick up its workspace and overrides.
echo "› Copying the consumer fixture to $work/app"
cp -R "$root/test/fixtures/consumer" "$work/app"
cd "$work/app"

# A git checkout like a real site, so `modules/config` finds the content directory from git.
git init -q
git add -A
git -c user.name=ci -c user.email=ci@localhost commit -qm fixture

echo "› Installing the packed layer"
npm pkg set "dependencies.comark-docs=file:$tarball" "packageManager=$(npm pkg get packageManager --prefix "$root" | tr -d '"')"
# pnpm applies only this workspace's overrides, so it needs the layer's (pkg.pr.new pins), as a site would.
overrides="$(awk '/^overrides:/ { on = 1; next } /^[^[:space:]#]/ { on = 0 } on && /^  [^[:space:]#]/' "$root/pnpm-workspace.yaml")"
if [ -n "$overrides" ]; then
  printf 'overrides:\n%s\nblockExoticSubdeps: false\n' "$overrides" >> pnpm-workspace.yaml
fi
pnpm install

echo "› Building"
# The build reads content from GitHub: the fixture's own, in this repository at the checked-out commit.
repo="${GITHUB_REPOSITORY:-comarkdown/comark-docs}"
NUXT_DOCS_GITHUB_OWNER="${repo%/*}" \
NUXT_DOCS_GITHUB_REPO="${repo#*/}" \
NUXT_DOCS_GITHUB_BRANCH="$(git -C "$root" rev-parse HEAD)" \
NUXT_DOCS_CONTENT_DIR=test/fixtures/consumer/content \
  pnpm exec nuxt build
