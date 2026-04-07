import { describe, it, expect } from "vitest";
import { generateIdentity, identityFromSeed, exportSeed, importSeed } from "./keys";

describe("identity", () => {
  it("seed jest 32-bajtowy", () => {
    const id = generateIdentity();
    expect(id.seed.length).toBe(32);
  });

  it("ten sam seed daje tę samą tożsamość (deterministyczne wyprowadzenie)", () => {
    const seed = new Uint8Array(32).map((_, i) => i);
    const a = identityFromSeed(seed);
    const b = identityFromSeed(seed);
    expect(a.sig.edPub).toEqual(b.sig.edPub);
    expect(a.sig.edPriv).toEqual(b.sig.edPriv);
    expect(a.kem.xPub).toEqual(b.kem.xPub);
    expect(a.kem.xPriv).toEqual(b.kem.xPriv);
  });

  it("różne seedy → różne klucze", () => {
    const a = identityFromSeed(new Uint8Array(32).fill(1));
    const b = identityFromSeed(new Uint8Array(32).fill(2));
    expect(a.sig.edPub).not.toEqual(b.sig.edPub);
    expect(a.kem.xPub).not.toEqual(b.kem.xPub);
  });

  it("ed25519 i x25519 secret w obrębie jednej tożsamości są różne", () => {
    const id = generateIdentity();
    expect(id.sig.edPriv).not.toEqual(id.kem.xPriv);
  });

  it("export/import seeda przez base32 jest stratny zerowo", () => {
    const id = generateIdentity();
    const b32 = exportSeed(id);
    const restored = importSeed(b32);
    expect(restored.seed).toEqual(id.seed);
    expect(restored.sig.edPub).toEqual(id.sig.edPub);
    expect(restored.kem.xPub).toEqual(id.kem.xPub);
  });

  it("wymaga seeda dokładnie 32B", () => {
    expect(() => identityFromSeed(new Uint8Array(31))).toThrow();
    expect(() => identityFromSeed(new Uint8Array(33))).toThrow();
  });
});
