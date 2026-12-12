/**
 * The DTCG JSON source adapter. It preserves the source bytes and exposes
 * the deterministic token paths and aliases through the shared IR.
 */
import { decoder, groupFor, inference, preserve } from "./common.js";
import { dtcgDocument } from "./documents.js";
import type { IntakeAdapter } from "./types.js";

export const dtcgAdapter: IntakeAdapter = {
  id: "dtcg",
  formats: ["DTCG JSON"],
  async detect(source) {
    if (source.kind !== "file" || !/\.json$/i.test(source.name)) return null;
    return decoder.decode(source.bytes).includes('"$value"')
      ? { confidence: 0.9, reason: "JSON contains DTCG $value tokens" }
      : null;
  },
  async import(source, options) {
    if (source.kind !== "file") throw new TypeError("DTCG intake requires a file");
    const preserved = preserve(source.name, source.bytes, source.mediaType);
    const document = dtcgDocument(decoder.decode(source.bytes), source.name).document;
    for (const token of document.variables) token.group = groupFor(token.type ?? "string");
    return {
      adapterId: "dtcg",
      document,
      sources: [preserved],
      inferences: document.variables.map((token) => inference(`/tokens/${token.name}`, "high", "Explicit DTCG token path and value", preserved.id)),
      diagnostics: [],
    };
  },
};
