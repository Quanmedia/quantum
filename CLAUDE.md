# Quantum Chat — Claude notes

## Deploy branch (READ THIS FIRST)

**Live branch = `claude/distribution-packaging-XOES2`.**

It's the only branch the GitHub Pages deploy listens to. The `release.yml`
workflow triggers on `main` and `claude/distribution-packaging-XOES2`; only
the latter exists on the remote, and it's what's served at
<https://quanmedia.github.io/quantum/>.

**When shipping any change the user wants live:**

1. Land the work on whatever task branch you've been given
2. Fast-forward / merge it onto `claude/distribution-packaging-XOES2`
3. `git push -u origin claude/distribution-packaging-XOES2`
4. The release workflow will build + deploy to Pages automatically

Never push to a different branch expecting it to go live. There is no `main`.

## Build variants

- `npm run build` — default, base `./`, generic dist/
- `npm run build:pages` — base `/quantum/`, for GitHub Pages
- `npm run build:relative` — base `./`, for Docker / portable / IPFS
- `npm run build:single` — single-file `dist/index.html`, runs
  `scripts/inline-public-assets.mjs` afterwards to fold public/ into data URIs

The runtime self-replicator at `src/distribute/selfReplicate.ts` does the
equivalent of `build:single` live in the browser against whatever build the
user is currently running.
