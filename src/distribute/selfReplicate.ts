/**
 * Self-replication: fetches the pre-built single-file HTML that CI bundles
 * alongside the live deployment and hands it back as a Blob.
 *
 * The release workflow runs `npm run build:single` (via vite-plugin-singlefile
 * + scripts/inline-public-assets.mjs) and drops the resulting
 * `quantum-chat.html` into every dist flavour (Pages, relative, Docker,
 * portable, IPFS). That file is a genuine single-chunk, zero-import, fully
 * inlined standalone document — it's also published as a GitHub release
 * asset, so we know it works.
 *
 * Previously this file tried to rebuild that HTML at runtime by scraping
 * the live multi-chunk bundle, rewriting static + dynamic imports, and
 * stitching blob URLs together. That approach had too many moving parts
 * (chunk graph, topo sort, import rewriting, asset injection) and broke in
 * practice. Fetching the prebuilt artifact is simpler, faster, and matches
 * the release asset byte-for-byte.
 */

export type SelfReplicateProgress = {
  stage: string;
  done: number;
  total: number;
};

export type SelfReplicateOptions = {
  onProgress?: (p: SelfReplicateProgress) => void;
};

/**
 * Fetches the pre-built single-file HTML co-located with the running app
 * and returns it as a Blob. Throws if the file isn't reachable (e.g. when
 * running `npm run dev` locally — the dev server doesn't serve it).
 */
export async function buildStandaloneHtml(
  opts: SelfReplicateOptions = {},
): Promise<Blob> {
  const { onProgress } = opts;
  const base = import.meta.env.BASE_URL || "./";
  const url = new URL("quantum-chat.html", new URL(base, location.href));

  onProgress?.({ stage: "pobieranie pliku", done: 0, total: 1 });
  const res = await fetch(url.toString(), { cache: "no-cache" });
  if (!res.ok) {
    throw new Error(
      `nie znaleziono quantum-chat.html (${res.status}) — ten build nie ma ` +
        `wbudowanego single-file (spróbuj wersji hostowanej lub zbuduj ` +
        `lokalnie: npm run build:single)`,
    );
  }

  // Stream the body so progress updates mean something on slow links.
  const total = Number(res.headers.get("content-length")) || 0;
  const reader = res.body?.getReader();
  if (!reader) {
    const blob = await res.blob();
    onProgress?.({ stage: "gotowe", done: 1, total: 1 });
    return new Blob([blob], { type: "text/html" });
  }

  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      onProgress?.({
        stage: "pobieranie pliku",
        done: received,
        total: total || received,
      });
    }
  }
  onProgress?.({ stage: "gotowe", done: received, total: received });
  return new Blob(chunks as BlobPart[], { type: "text/html" });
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
