import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  canonicalBytes,
  documentIntegrity,
  sha256,
} from "../src/integrity/index.js";

describe("document integrity", () => {
  it("hashes bytes as a sha256 integrity value", () => {
    expect(sha256("abc")).toBe(
      `sha256:${createHash("sha256").update("abc").digest("hex")}`,
    );
  });

  it("hashes documents regardless of key order", () => {
    expect(documentIntegrity({ a: 1, b: [2, 3] })).toBe(
      documentIntegrity({ b: [2, 3], a: 1 }),
    );
    expect(documentIntegrity({ a: 1 })).not.toBe(documentIntegrity({ a: 2 }));
  });

  it("writes canonical bytes", () => {
    expect(new TextDecoder().decode(canonicalBytes({ b: 1, a: 2 }))).toBe(
      '{"a":2,"b":1}',
    );
  });
});
