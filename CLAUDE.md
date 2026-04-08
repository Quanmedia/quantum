# Quantum Chat — Claude notes

## Anonimowość (READ THIS SECOND)

**Ten projekt MA być anonimowy — to wymóg, nie preferencja.** Libertariański
duch, zero tracking-u, zero powiązań z realnym autorem / organizacją.

Przy każdej zmianie upewnij się, że NIE wprowadzasz:

- Twardych referencji do konkretnego ownera GitHub / GHCR / domeny (zawsze
  używaj placeholdera `<owner>` w docsach i przykładach). Release pipeline
  ma działać na dowolnym forku przez `${{ github.repository }}`.
- Nazwisk, maili, handle-i, nazw firm w kodzie, docsach, komentarzach ani
  commit messagach.
- Metadata w assetach binarnych (PNG/JPG XMP, EXIF, iTXt, `Adobe
  Photoshop`, timestamp-ów w lokalnej strefie itp.). Gdy dodajesz nowy
  obraz: przepuść go przez Pillow roundtrip (`Image.frombytes(mode, size,
  tobytes()).save(..., optimize=True)`) albo `exiftool -all=`.
- Informacji z autorskich commitów (`git config user.name` / `user.email`
  muszą być generyczne — np. `anon` / `anon@localhost`).

Historia gita była czyszczona `git filter-repo` — jeżeli pojawią się
ponownie commity z rozpoznawalnym autorem, zrób restrip przed pushem na
jakikolwiek branch.

## Deploy branch (READ THIS FIRST)

**Live branch = `claude/p2p-encrypted-chat-app-E7mPX`** (also the default
branch on origin / HEAD).

This is the *only* branch that auto-deploys. `release.yml` triggers on
`main` and `claude/p2p-encrypted-chat-app-E7mPX`; `main` doesn't exist yet,
so in practice everything ships through the latter. It is what GitHub Pages
serves for whatever fork you happen to be working in
(`https://<owner>.github.io/quantum/`).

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
