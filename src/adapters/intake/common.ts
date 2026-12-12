/**
 * Shared intake helpers.
 *
 * Every adapter preserves its input, records an inference per mapping it
 * made, and builds the same empty IR document to fill. The token GROUP is
 * derived from the token's type rather than the source's own grouping, so
 * the groups are the same whatever the source format is.
 */
import { extname } from "node:path";
import type {
  Diagnostic,
  IRDocument,
  IRFrame,
  IRVariable,
  JsonValue,
} from "../../contracts/index.js";
import { sha256 } from "../../integrity/index.js";
import type { IntakeInference, PreservedSource } from "./types.js";

export const decoder = new TextDecoder();

/** The media type for a file name, by extension. */
export function mediaTypeFor(path: string): string {
  const extension = extname(path).toLowerCase();
  return (
    {
      ".css": "text/css",
      ".gif": "image/gif",
      ".html": "text/html",
      ".htm": "text/html",
      ".jpeg": "image/jpeg",
      ".jpg": "image/jpeg",
      ".json": "application/json",
      ".md": "text/markdown",
      ".otf": "font/otf",
      ".png": "image/png",
      ".svg": "image/svg+xml",
      ".ttf": "font/ttf",
      ".webp": "image/webp",
      ".woff": "font/woff",
      ".woff2": "font/woff2",
    }[extension] ?? "application/octet-stream"
  );
}

/** Preserve a file byte for byte, identified by its digest. */
export function preserve(
  name: string,
  bytes: Uint8Array,
  mediaType = mediaTypeFor(name),
): PreservedSource {
  const integrity = sha256(bytes);
  return { id: integrity, name, mediaType, bytes, integrity };
}

/** Record one inferred mapping. */
export function inference(
  path: string,
  confidence: IntakeInference["confidence"],
  reason: string,
  sourceId: string,
): IntakeInference {
  return { path, confidence, reason, sourceId };
}

const GROUP_BY_TYPE: Record<string, string> = {
  boolean: "booleans",
  color: "colors",
  dimension: "spacing",
  fontFamily: "typography",
  fontWeight: "typography",
  number: "numbers",
  string: "strings",
};

/** The IR group a token belongs to, from its type. */
export function groupFor(type: string): string {
  return GROUP_BY_TYPE[type] ?? "strings";
}

export function sourceGroup(name: string, value: unknown): string {
  if (typeof value === "string" && /^(?:#|rgb\()/i.test(value)) return "colors";
  if (typeof value === "string" && /^-?[\d.]+(?:px|rem|em|%|s|ms)$/i.test(value)) return "spacing";
  if (typeof value === "string" && !["true", "false"].includes(value)) return "other";
  return groupFor(tokenType(value));
}

/** The token type a value implies, with the source's own hint winning. */
export function tokenType(value: unknown, hint?: string): string {
  if (
    hint === "color" ||
    (typeof value === "string" && /^#[0-9a-f]{3,8}$/i.test(value))
  )
    return "color";
  if (
    hint === "dimension" ||
    (typeof value === "string" && /^-?[\d.]+(?:px|rem|em|%|s|ms)$/.test(value))
  )
    return "dimension";
  if (hint === "number" || typeof value === "number") return "number";
  if (hint === "fontFamily") return "fontFamily";
  if (hint === "fontWeight") return "fontWeight";
  if (typeof value === "boolean") return "boolean";
  return "string";
}

/** Build an IR variable from a named token value. */
export function variable(input: {
  name: string;
  value: unknown;
  hint?: string;
  alias?: string;
  description?: string;
}): IRVariable {
  const type = tokenType(input.value, input.hint);
  return {
    name: input.name,
    group: groupFor(type),
    value:
      typeof input.value === "string"
        ? input.value
        : JSON.stringify(input.value ?? null),
    type,
    ...(input.alias ? { alias: input.alias } : {}),
    ...(input.description ? { description: input.description } : {}),
  };
}

/** The empty IR document every adapter fills. */
export function emptyDocument(id: string, name = id): IRDocument {
  return { version: "intake", name, variables: [], frames: [] };
}

/** One finding, in the generic diagnostic shape. */
export function diagnostic(
  severity: Diagnostic["severity"],
  code: string,
  message: string,
  path?: string,
  details?: Record<string, JsonValue>,
): Diagnostic {
  return {
    code,
    severity,
    message,
    ...(path === undefined ? {} : { path }),
    ...(details === undefined ? {} : { details }),
  };
}

/**
 * A frame for one static specimen.
 *
 * The frame is named for the specimen's identity and its root carries the
 * element the source used, so the conventions read from the name stay the
 * ones the source declared.
 */
export function staticFrame(
  id: string,
  name: string,
  tag: string,
  text: string,
): IRFrame {
  return {
    id,
    name,
    states: [""],
    transitions: [],
    root: {
      id: `${id}-root`,
      name: tag,
      kind: text ? "text" : "group",
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      resize: { kind: "hug" },
      children: [],
      lane: "atom",
      ...(text ? { text } : {}),
    },
  };
}
