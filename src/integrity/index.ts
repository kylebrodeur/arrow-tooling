/**
 * Document and byte integrity.
 *
 * Everything downstream compares `sha256:<hex>` values, so there is one
 * place that computes them and one canonical form they are computed over.
 */
import { createHash } from "node:crypto";
import type { JsonValue, Sha256Integrity } from "../contracts/common.js";
import { canonicalJson } from "./canonical.js";

/** The digest of exact bytes. */
export function sha256(bytes: string | Uint8Array): Sha256Integrity {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

/** The canonical bytes of a JSON document. */
export function canonicalBytes(value: unknown): Buffer {
  return Buffer.from(canonicalJson(value as JsonValue));
}

/**
 * The integrity of a JSON document.
 *
 * Key order does not matter here: two documents with the same data have
 * the same integrity.
 */
export function documentIntegrity(value: unknown): Sha256Integrity {
  return sha256(canonicalBytes(value));
}
