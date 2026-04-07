import { describe, it, expect } from "vitest";
import {
  canonicalJSONStringify,
  bytesToBase32,
  base32ToBytes,
  bytesToHex,
  hexToBytes,
} from "./encoding";

describe("canonicalJSONStringify", () => {
  it("sortuje klucze alfabetycznie niezależnie od kolejności wpisywania", () => {
    const a = { b: 1, a: 2, c: 3 };
    const b = { c: 3, a: 2, b: 1 };
    expect(canonicalJSONStringify(a)).toBe(canonicalJSONStringify(b));
    expect(canonicalJSONStringify(a)).toBe('{"a":2,"b":1,"c":3}');
  });

  it("rekurencyjnie sortuje zagnieżdżone obiekty", () => {
    const a = { x: { z: 1, y: 2 }, w: [{ b: 1, a: 2 }] };
    const b = { w: [{ a: 2, b: 1 }], x: { y: 2, z: 1 } };
    expect(canonicalJSONStringify(a)).toBe(canonicalJSONStringify(b));
  });

  it("zachowuje kolejność tablic", () => {
    expect(canonicalJSONStringify([3, 1, 2])).toBe("[3,1,2]");
  });

  it("obsługuje null, boolean, string, number", () => {
    expect(canonicalJSONStringify(null)).toBe("null");
    expect(canonicalJSONStringify(true)).toBe("true");
    expect(canonicalJSONStringify(false)).toBe("false");
    expect(canonicalJSONStringify("ab\"c")).toBe('"ab\\"c"');
    expect(canonicalJSONStringify(42)).toBe("42");
  });

  it("daje ten sam wynik dla 10 losowych permutacji kluczy", () => {
    const obj = { v: 1, ts: 100, foo: "bar", arr: [1, 2, 3], nested: { a: 1, b: 2, c: 3 } };
    const expected = canonicalJSONStringify(obj);
    for (let i = 0; i < 10; i++) {
      const keys = Object.keys(obj).sort(() => Math.random() - 0.5);
      const shuffled: any = {};
      for (const k of keys) shuffled[k] = (obj as any)[k];
      expect(canonicalJSONStringify(shuffled)).toBe(expected);
    }
  });
});

describe("base32 roundtrip", () => {
  it("koduje i dekoduje przykładowe bajty", () => {
    const data = new Uint8Array([0, 1, 2, 3, 4, 5, 250, 255]);
    const enc = bytesToBase32(data);
    expect(base32ToBytes(enc)).toEqual(data);
  });

  it("32-bajtowy seed → 52 znaki", () => {
    const seed = new Uint8Array(32).map((_, i) => i);
    const enc = bytesToBase32(seed);
    expect(enc.length).toBe(52);
    expect(base32ToBytes(enc)).toEqual(seed);
  });

  it("losowe długości", () => {
    for (let len = 1; len < 64; len++) {
      const arr = new Uint8Array(len);
      for (let i = 0; i < len; i++) arr[i] = (i * 31 + 7) & 0xff;
      expect(base32ToBytes(bytesToBase32(arr))).toEqual(arr);
    }
  });
});

describe("hex roundtrip", () => {
  it("koduje i dekoduje", () => {
    const data = new Uint8Array([0, 15, 16, 255]);
    expect(bytesToHex(data)).toBe("000f10ff");
    expect(hexToBytes("000f10ff")).toEqual(data);
  });
});
