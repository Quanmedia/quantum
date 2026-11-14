# Quantum Chat — Claude notes

## Deploy branch (READ THIS FIRST)

**Live branch = `claude/p2p-encrypted-chat-app-E7mPX`** (also the default
branch on origin / HEAD).

This is the *only* branch that auto-deploys. `release.yml` triggers on
`main` and `claude/p2p-encrypted-chat-app-E7mPX`; `main` doesn't exist yet,
so in practice everything ships through the latter. It is what's served at
<https://quanmedia.github.io/quantum/>.

**When shipping any change the user wants live:**

1. Land the work on whatever task branch you've been given
2. Fast-forward / merge it onto `claude/p2p-encrypted-chat-app-E7mPX`
3. `git push -u origin claude/p2p-encrypted-chat-app-E7mPX`
4. The release workflow will build + deploy to Pages automatically

There is no `main` — the default branch is the deploy branch. Do not push
to any other branch expecting it to go live.

> Historical note: before 2026-04-08 there was a parallel `claude/
> distribution-packaging-XOES2` branch that also claimed to be "live".
> Its content (`distribute` tab, `selfReplicate.ts`, this file) has been
> merged into the default branch and that branch is now deprecated.
> Don't push to it, don't merge into it.

## Build variants

- `npm run build` — default, base `./`, generic dist/
- `npm run build:pages` — base `/quantum/`, for GitHub Pages
- `npm run build:relative` — base `./`, for Docker / portable / IPFS
- `npm run build:single` — single-file `dist/index.html`, runs
  `scripts/inline-public-assets.mjs` afterwards to fold public/ into data URIs

The runtime self-replicator at `src/distribute/selfReplicate.ts` does the
equivalent of `build:single` live in the browser against whatever build the
user is currently running.

Router: builds with a relative base (`./` — default, relative, single) use
`HashRouter` (routes live in `#/...`); only absolute-base builds
(`build:pages`) use `BrowserRouter`. A relative base with BrowserRouter
renders a blank page (`basename="."`) and breaks deep-link reloads.

## Tests

- `npm test` — unit + integration (local Nostr relay in
  `scripts/test-relay.mjs`, fake-indexeddb, 2–3 app instances)
- `npm run test:e2e` / `npm run test:e2e:pages` — two real Chromium
  contexts against a production build + local relay
