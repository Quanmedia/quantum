#!/usr/bin/env node
/**
 * Post-processes dist/index.html (single-file build) to inline files from
 * public/ as data URIs. Without this step, the standalone HTML still
 * references ./logo.png, ./watermark.png, ./snake.svg etc. via BASE_URL,
 * which breaks when the file is opened via double-click (file://) without
 * the assets alongside it.
 *
 * Only runs in single-file mode (invoked from `build:single` npm script).
 */

import { readFile, writeFile, readdir, unlink } from "node:fs/promises";
import { extname, join } from "node:path";

const DIST = "dist";
const HTML_PATH = join(DIST, "index.html");

const MIME = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function main() {
  let html = await readFile(HTML_PATH, "utf8");
  const entries = await readdir(DIST, { withFileTypes: true });

  const inlined = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const name = entry.name;
    if (name === "index.html") continue;

    const ext = extname(name).toLowerCase();
    const mime = MIME[ext];
    if (!mime) continue;

    const path = join(DIST, name);
    const bytes = await readFile(path);
    const b64 = bytes.toString("base64");
    const dataUri = `data:${mime};base64,${b64}`;

    // Replace every occurrence of "./name" and "name" when clearly used as
    // an asset path (in src, href, or url()). Scope the replacement so we
    // don't accidentally match unrelated strings.
    const patterns = [
      new RegExp(`(["'\`(])\\.\\/${escapeRegex(name)}(["'\`)])`, "g"),
      new RegExp(
        `(src=["']|href=["']|url\\()${escapeRegex(name)}(["')])`,
        "g",
      ),
    ];

    let replaced = false;
    for (const re of patterns) {
      if (re.test(html)) {
        html = html.replace(re, (_, pre, post) => `${pre}${dataUri}${post}`);
        replaced = true;
      }
    }

    if (replaced) {
      inlined.push({ name, size: bytes.length });
      await unlink(path);
    }
  }

  // Strip the manifest link / icon link — manifest doesn't exist in single
  // file mode and the favicon reference will 404 from file://.
  html = html.replace(
    /<link[^>]*rel=["'](?:manifest|apple-touch-icon)["'][^>]*>/g,
    "",
  );

  await writeFile(HTML_PATH, html, "utf8");

  // Clean up the _redirects, .nojekyll, manifest etc. that we don't want
  // alongside a "single file" artifact.
  const leftovers = await readdir(DIST, { withFileTypes: true });
  for (const entry of leftovers) {
    if (!entry.isFile()) continue;
    if (entry.name === "index.html") continue;
    await unlink(join(DIST, entry.name));
  }

  const total = inlined.reduce((acc, { size }) => acc + size, 0);
  console.log(
    `[inline-public-assets] Inlined ${inlined.length} asset(s), ${(total / 1024).toFixed(1)} KiB:`,
  );
  for (const { name, size } of inlined) {
    console.log(`  - ${name} (${(size / 1024).toFixed(1)} KiB)`);
  }
}

main().catch((err) => {
  console.error("[inline-public-assets] failed:", err);
  process.exit(1);
});
