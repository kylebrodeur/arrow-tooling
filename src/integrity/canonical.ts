/**
 * Canonical JSON.
 *
 * Integrity is compared across machines and across time, so the bytes of
 * a document have to be exactly reproducible. That means sorted object
 * keys, no insignificant whitespace, and no value that JSON cannot
 * represent: a NaN or an Infinity would silently hash to something
 * different on another serializer, so it is refused rather than written.
 */
import type { JsonValue } from "../contracts/common.js";

/**
 * Serialize a JSON value to canonical bytes.
 *
 * Object keys are sorted at every level, arrays keep their order, and
 * negative zero is written as zero. A non-finite number or a missing
 * object value throws a TypeError, because both would produce bytes that
 * do not round-trip.
 */
export function canonicalBytes(value: JsonValue): Buffer {
  return Buffer.from(canonicalJson(value), "utf8");
}

export function canonicalJson(value: JsonValue): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new TypeError("JSON number must be finite");
    return Object.is(value, -0) ? "0" : String(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const object = value as Record<string, JsonValue>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => {
      const child = object[key];
      if (child === undefined)
        throw new TypeError("JSON object value is missing");
      return `${JSON.stringify(key)}:${canonicalJson(child)}`;
    })
    .join(",")}}`;
}
