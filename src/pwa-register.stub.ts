// Stub used when building without VitePWA (e.g. single-file HTML).
// Matches the signature of `virtual:pwa-register` so the dynamic import
// in main.tsx resolves and becomes a no-op.
export function registerSW(_options?: unknown): () => Promise<void> {
  return async () => {};
}
