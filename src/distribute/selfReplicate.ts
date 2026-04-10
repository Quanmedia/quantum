/**
 * Runtime self-replication: fetches the currently running app from its own
 * origin and bundles it into a single self-contained HTML blob that can be
 * shared over pendrive, mail, IPFS, carrier pigeon, etc.
 *
 * Works from any regular Vite build (Pages, Netlify, Docker, portable) as
 * long as the server lets us fetch `index.html` and the referenced assets.
 *
 * Output is a standalone document with:
 *
 *   - all <link rel="stylesheet"> inlined as <style>
 *   - all entry + dynamic JS chunks inlined into one bootloader script
 *     that re-creates them as blob: URLs and rewires static/dynamic imports
 *   - all <link rel="icon"> / "apple-touch-icon" / <img> inlined as data URIs
 *   - public assets referenced from JS/CSS (BASE_URL + "logo.png" etc.)
 *     rewritten to data URIs
 *   - the PWA manifest link stripped (doesn't work from file://)
 *
 * The multi-chunk approach: Vite produces an entry bundle plus N dynamically-
 * imported sub-bundles (for jspdf, workbox, PWA register, ...). We:
 *
 *   1. Transitively fetch the entry + every chunk it references.
 *   2. Build a static-import dependency graph (sub-chunks may static-import
 *      the entry for shared helpers; Vite+Rollup standard pattern).
 *   3. Topologically sort so every chunk's static deps already have blob
 *      URLs when the chunk itself is materialized.
 *   4. At *runtime inside the exported file*, walk that order, rewrite
 *      each chunk's `from"./X.js"` string literals to the freshly-minted
 *      blob URL, and install a global `__qImport` shim so dynamic imports
 *      (which we pre-rewrote) can look up URLs lazily.
 *
 * The net effect: the exported HTML runs standalone from file://, chunked
 * code-splitting included. Zero build step, zero server, zero git.
 */

// Public assets (in /public). These get rewritten inside inlined JS/CSS
// so references like `${BASE_URL}logo.png` resolve even when the resulting
// file is opened via file://. Keep in sync with public/.
const PUBLIC_ASSETS = [
  "favicon.svg",
  "icon-192.png",
  "icon-512.png",
  "logo.png",
  "logo-white.png",
  "snake.svg",
  "watermark.png",
];

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function extOf(url: string): string {
  const clean = url.split("?")[0].split("#")[0];
  const dot = clean.lastIndexOf(".");
  return dot >= 0 ? clean.slice(dot).toLowerCase() : "";
}

function basenameOf(pathOrUrl: string): string {
  const clean = pathOrUrl.split("?")[0].split("#")[0];
  const slash = clean.lastIndexOf("/");
  return slash >= 0 ? clean.slice(slash + 1) : clean;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new Error(`fetch ${url} → ${res.status}`);
  return res.text();
}

async function fetchAsDataUri(url: string): Promise<string> {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new Error(`fetch ${url} → ${res.status}`);
  const blob = await res.blob();
  const mime = blob.type || MIME_BY_EXT[extOf(url)] || "application/octet-stream";
  const buf = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < buf.length; i += CHUNK) {
    binary += String.fromCharCode.apply(
      null,
      buf.subarray(i, i + CHUNK) as unknown as number[],
    );
  }
  const b64 = btoa(binary);
  return `data:${mime};base64,${b64}`;
}

// ───────────────────────── chunk discovery ─────────────────────────

type ChunkInfo = {
  basename: string;
  url: string;
  source: string;
  staticDeps: Set<string>; // set of basenames
};

// Matches:  from"./foo.js"  ·  from "./foo.js"  ·  import"./foo.js"  ·
//           import "./foo.js"
// Does NOT match: import("./foo.js")  — the `(` breaks \s* → quote.
const STATIC_IMPORT_RE =
  /(\bfrom\b|\bimport\b)(\s*)(["'`])(\.[^"'`]+?\.js)\3/g;

// Matches: import("./foo.js")  with optional whitespace
const DYNAMIC_IMPORT_RE =
  /\bimport\s*\(\s*(["'`])(\.[^"'`]+?\.js)\1\s*\)/g;

async function discoverChunks(entryUrl: string): Promise<{
  entry: string;
  chunks: Map<string, ChunkInfo>;
}> {
  const chunks = new Map<string, ChunkInfo>();
  const queue: string[] = [entryUrl];
  const entryBasename = basenameOf(entryUrl);

  while (queue.length) {
    const url = queue.shift()!;
    const base = basenameOf(url);
    if (chunks.has(base)) continue;

    const source = await fetchText(url);
    const staticDeps = new Set<string>();

    // Static imports — these determine topo order.
    for (const m of source.matchAll(STATIC_IMPORT_RE)) {
      const relPath = m[4];
      const refUrl = new URL(relPath, url).toString();
      const refBase = basenameOf(refUrl);
      staticDeps.add(refBase);
      if (!chunks.has(refBase)) queue.push(refUrl);
    }

    // Dynamic imports — also need to be fetched, but don't affect topo.
    for (const m of source.matchAll(DYNAMIC_IMPORT_RE)) {
      const relPath = m[2];
      const refUrl = new URL(relPath, url).toString();
      const refBase = basenameOf(refUrl);
      if (!chunks.has(refBase)) queue.push(refUrl);
    }

    chunks.set(base, { basename: base, url, source, staticDeps });
  }

  return { entry: entryBasename, chunks };
}

/**
 * Kahn-style topological sort. Returns basenames in an order where every
 * chunk appears after all its static deps. Cyclic static deps (shouldn't
 * happen in Vite output but defensively) are broken by emitting the cycle's
 * members in discovery order.
 */
function topoSort(chunks: Map<string, ChunkInfo>): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  const stack = new Set<string>();

  function visit(name: string) {
    if (seen.has(name)) return;
    if (stack.has(name)) return; // cycle — bail
    stack.add(name);
    const info = chunks.get(name);
    if (info) {
      for (const dep of info.staticDeps) visit(dep);
    }
    stack.delete(name);
    seen.add(name);
    result.push(name);
  }

  for (const name of chunks.keys()) visit(name);
  return result;
}

/**
 * Rewrite every `import("./X.js")` call in the given source to
 * `globalThis.__qImport("./X.js")`, preserving the original path string
 * so the runtime loader can look up the matching blob URL by basename.
 */
function rewriteDynamicImports(source: string): string {
  return source.replace(DYNAMIC_IMPORT_RE, (_m, q, path) => {
    return `globalThis.__qImport(${q}${path}${q})`;
  });
}

// The runtime loader script that we inject into the exported file. It:
//   1. Reads REGISTRY (basename → pre-rewritten source)
//   2. In topo order, substitutes every `from"./X.js"` with the blob URL of
//      X (which was created earlier in the walk), then creates a blob URL
//      for the current chunk
//   3. Exposes __qImport for dynamic imports to look up at call time
//   4. Imports the entry blob URL to boot the app
//
// Kept as a template string because it's injected verbatim into the HTML.
// NOTE: this runs in the *exported* file, not in the current one.
// Built from an array of lines to avoid the escape-hell of embedding regex
// literals inside a template literal. This runs verbatim in the *exported*
// file — not in the current running app.
const RUNTIME_LOADER = [
  "(async function quantumSelfBoot() {",
  "  var REGISTRY = window.__Q_REGISTRY__;",
  "  var SORTED = window.__Q_SORTED__;",
  "  var ENTRY = window.__Q_ENTRY__;",
  "  if (!REGISTRY || !SORTED || !ENTRY) {",
  '    console.error("[quantum] self-boot registry missing");',
  "    return;",
  "  }",
  "  var URLS = Object.create(null);",
  // Match static imports: from"./x.js" / from '/x.js' / import"./x.js"
  // Quote class is just "|' because Vite never emits backtick specifiers.
  '  var STATIC_RE = /(\\bfrom\\b|\\bimport\\b)(\\s*)(["\'])(\\.[^"\']+?\\.js)\\3/g;',
  "  function baseOf(p) {",
  '    var clean = p.split("?")[0].split("#")[0];',
  '    var i = clean.lastIndexOf("/");',
  "    return i >= 0 ? clean.slice(i + 1) : clean;",
  "  }",
  "  function rewriteStatic(src) {",
  "    return src.replace(STATIC_RE, function (m, kw, sp, q, path) {",
  "      var url = URLS[baseOf(path)];",
  "      if (!url) return m;",
  "      return kw + sp + q + url + q;",
  "    });",
  "  }",
  "  for (var i = 0; i < SORTED.length; i++) {",
  "    var name = SORTED[i];",
  "    var raw = REGISTRY[name];",
  '    if (typeof raw !== "string") continue;',
  "    var src = rewriteStatic(raw);",
  "    URLS[name] = URL.createObjectURL(",
  '      new Blob([src], { type: "application/javascript" })',
  "    );",
  "  }",
  "  globalThis.__qImport = function (path) {",
  "    var url = URLS[baseOf(path)];",
  '    if (!url) return Promise.reject(new Error("unknown chunk: " + path));',
  "    return import(url);",
  "  };",
  // Clean up so the registry strings can be GC'd after all blobs are live.
  "  delete window.__Q_REGISTRY__;",
  "  delete window.__Q_SORTED__;",
  "  delete window.__Q_ENTRY__;",
  "  try {",
  "    await import(URLS[ENTRY]);",
  "  } catch (err) {",
  '    console.error("[quantum] boot failed:", err);',
  "  }",
  "})();",
].join("\n");

// ───────────────────────── public API ─────────────────────────

export type SelfReplicateProgress = {
  stage: string;
  done: number;
  total: number;
};

export type SelfReplicateOptions = {
  onProgress?: (p: SelfReplicateProgress) => void;
};

/**
 * Builds a single-file HTML blob of the currently running app. Safe to
 * call from any route — does not mutate the live document.
 */
export async function buildStandaloneHtml(
  opts: SelfReplicateOptions = {},
): Promise<Blob> {
  const { onProgress } = opts;
  const base = import.meta.env.BASE_URL || "./";
  const baseUrl = new URL(base, location.href).toString();
  const htmlUrl = new URL("index.html", baseUrl).toString();

  onProgress?.({ stage: "pobieranie index.html", done: 0, total: 1 });
  const htmlText = await fetchText(htmlUrl);

  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlText, "text/html");

  // 1. Kill modulepreload hints — we're inlining the scripts anyway.
  doc.querySelectorAll('link[rel="modulepreload"]').forEach((el) => el.remove());

  // 2. Inline stylesheets.
  const cssLinks = Array.from(
    doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href]'),
  );
  for (let i = 0; i < cssLinks.length; i++) {
    onProgress?.({ stage: "inline css", done: i, total: cssLinks.length });
    const link = cssLinks[i];
    const href = link.getAttribute("href")!;
    const url = new URL(href, htmlUrl).toString();
    try {
      const css = await fetchText(url);
      const style = doc.createElement("style");
      style.textContent = css;
      link.replaceWith(style);
    } catch (err) {
      console.warn("[selfReplicate] skipping css:", href, err);
    }
  }

  // 3. Discover + inline JS chunks.
  const entryScripts = Array.from(
    doc.querySelectorAll<HTMLScriptElement>('script[type="module"][src], script[src]'),
  );
  // Quantum ships exactly one entry <script> in the built index.html. If there
  // are multiple (future), treat the first as entry and fold the rest into
  // the registry as additional pre-imports. For now we handle the common 1-
  // entry case and log a warning otherwise.
  if (entryScripts.length === 0) {
    throw new Error(
      "nie znaleziono <script src> w index.html — ten build nie jest obsługiwany",
    );
  }
  if (entryScripts.length > 1) {
    console.warn(
      "[selfReplicate] >1 script[src] in index.html, using first as entry",
    );
  }

  onProgress?.({ stage: "wykrywanie chunków JS", done: 0, total: 1 });
  const entryScript = entryScripts[0];
  const entrySrc = entryScript.getAttribute("src")!;
  const entryUrl = new URL(entrySrc, htmlUrl).toString();
  const { entry, chunks } = await discoverChunks(entryUrl);

  onProgress?.({
    stage: "inline JS chunks",
    done: 0,
    total: chunks.size,
  });

  // Pre-rewrite every chunk's dynamic imports to __qImport shim calls.
  const registry: Record<string, string> = {};
  let processed = 0;
  for (const [name, info] of chunks) {
    registry[name] = rewriteDynamicImports(info.source);
    processed++;
    onProgress?.({
      stage: "inline JS chunks",
      done: processed,
      total: chunks.size,
    });
  }

  const sorted = topoSort(chunks);

  // Remove the original entry <script src> and every other script[src]
  // (we've now absorbed them).
  entryScripts.forEach((s) => s.remove());

  // 3b. Normalize BASE_URL in the registry. The live build may use an
  // absolute base like "/quantum/" which is baked into every compiled
  // `import.meta.env.BASE_URL` reference. In the standalone file these
  // paths must be relative ("./") so that router basenames, dynamic URL
  // construction, and any remaining asset references resolve correctly
  // from file:// or any other origin.
  const compiledBase = import.meta.env.BASE_URL; // e.g. "/quantum/"
  if (compiledBase && compiledBase !== "./" && compiledBase !== "/") {
    const baseRe = new RegExp(escapeRegex(compiledBase), "g");
    for (const name of Object.keys(registry)) {
      registry[name] = registry[name].replace(baseRe, "./");
    }
  }

  // 4. Inline icons, apple-touch-icon, and <img> as data URIs.
  const iconLinks = Array.from(
    doc.querySelectorAll<HTMLLinkElement>(
      'link[rel="icon"][href], link[rel="apple-touch-icon"][href]',
    ),
  );
  const imgs = Array.from(doc.querySelectorAll<HTMLImageElement>("img[src]"));
  const assetTotal = iconLinks.length + imgs.length;
  let assetDone = 0;
  for (const link of iconLinks) {
    onProgress?.({
      stage: "inline static assets",
      done: assetDone++,
      total: assetTotal,
    });
    const href = link.getAttribute("href")!;
    if (href.startsWith("data:")) continue;
    try {
      link.setAttribute(
        "href",
        await fetchAsDataUri(new URL(href, htmlUrl).toString()),
      );
    } catch (err) {
      console.warn("[selfReplicate] skipping icon:", href, err);
    }
  }
  for (const img of imgs) {
    onProgress?.({
      stage: "inline static assets",
      done: assetDone++,
      total: assetTotal,
    });
    const src = img.getAttribute("src")!;
    if (src.startsWith("data:")) continue;
    try {
      img.setAttribute(
        "src",
        await fetchAsDataUri(new URL(src, htmlUrl).toString()),
      );
    } catch (err) {
      console.warn("[selfReplicate] skipping img:", src, err);
    }
  }

  // 5. Rewrite references to known public assets inside the JS chunks
  // and any inline styles. Vite's compiled code does `${BASE_URL}logo.png`
  // which becomes a plain string in the bundle — we swap those string
  // literals for data URIs. Same trick as scripts/inline-public-assets.mjs,
  // just at runtime. We scan every chunk's source (still in `registry`).
  const assetMap = new Map<string, string>();
  for (let i = 0; i < PUBLIC_ASSETS.length; i++) {
    const asset = PUBLIC_ASSETS[i];
    onProgress?.({
      stage: "inline public assets",
      done: i,
      total: PUBLIC_ASSETS.length,
    });
    try {
      const url = new URL(asset, baseUrl).toString();
      assetMap.set(asset, await fetchAsDataUri(url));
    } catch {
      // asset not present in this build — skip
    }
  }

  function rewriteAssetRefs(text: string): string {
    for (const [asset, dataUri] of assetMap) {
      const esc = escapeRegex(asset);
      const patterns: RegExp[] = [
        new RegExp(`(["'\`])(?:\\.?\\/)?${esc}(["'\`])`, "g"),
        new RegExp(`(["'\`])[^"'\`\\s]*\\/${esc}(["'\`])`, "g"),
        new RegExp(`url\\(([^)]*\\/)?${esc}\\)`, "g"),
      ];
      for (const re of patterns) {
        text = text.replace(re, (match, ...rest) => {
          if (match.startsWith("url(")) return `url(${dataUri})`;
          const pre = rest[0];
          const post = rest[1];
          return `${pre}${dataUri}${post}`;
        });
      }
    }
    return text;
  }

  for (const name of Object.keys(registry)) {
    registry[name] = rewriteAssetRefs(registry[name]);
  }
  doc.querySelectorAll("style").forEach((style) => {
    if (style.textContent) style.textContent = rewriteAssetRefs(style.textContent);
  });

  // 6. Inject the registry + runtime loader. Every "<" is escaped to \u003c
  // so a chunk containing literal "</script>" can't prematurely close our
  // wrapping <script> tag.
  function safeJson(v: unknown): string {
    return JSON.stringify(v).replace(/</g, "\\u003c");
  }
  const registryJson = doc.createElement("script");
  registryJson.textContent =
    "window.__Q_REGISTRY__ = " +
    safeJson(registry) +
    "; window.__Q_SORTED__ = " +
    safeJson(sorted) +
    "; window.__Q_ENTRY__ = " +
    safeJson(entry) +
    ";";
  doc.body.appendChild(registryJson);

  const loader = doc.createElement("script");
  loader.setAttribute("type", "module");
  loader.textContent = RUNTIME_LOADER;
  doc.body.appendChild(loader);

  // 7. Strip things that don't belong in a file:// single-file build.
  doc.querySelectorAll('link[rel="manifest"]').forEach((el) => el.remove());

  // 8. Leave a breadcrumb so the exported file is identifiable.
  const marker = doc.createComment(
    ` quantum-chat · self-replicated · ${new Date().toISOString()} · from ${location.href} · chunks=${sorted.length} `,
  );
  doc.documentElement.insertBefore(marker, doc.documentElement.firstChild);

  onProgress?.({ stage: "gotowe", done: 1, total: 1 });

  const html = "<!doctype html>\n" + doc.documentElement.outerHTML;
  return new Blob([html], { type: "text/html" });
}

/**
 * Trigger a browser download of the given blob with the given filename.
 */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
