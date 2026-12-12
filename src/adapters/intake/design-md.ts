/**
 * The DESIGN.md source adapter. Frontmatter token tables become IR variables;
 * narrative is retained as notes and guidance-only sections remain source
 * material rather than fabricated UI frames.
 */
import { designMdDocument } from "./documents.js";
import { decoder, inference, preserve } from "./common.js";
import type { IntakeAdapter } from "./types.js";

const frontmatterPattern = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

export const designMdAdapter: IntakeAdapter = {
  id: "design-md",
  formats: ["DESIGN.md"],
  async detect(source) {
    if (source.kind !== "file" || !/\.md$/i.test(source.name)) return null;
    return frontmatterPattern.test(decoder.decode(source.bytes))
      ? { confidence: 0.95, reason: "Markdown with DESIGN.md frontmatter" }
      : null;
  },
  async import(source, options) {
    if (source.kind !== "file") throw new TypeError("DESIGN.md intake requires a file");
    const content = decoder.decode(source.bytes);
    const preserved = preserve(source.name, source.bytes, source.mediaType);
    const converted = designMdDocument(content, source.name);
    return {
      adapterId: "design-md",
      document: converted.document,
      sources: [preserved],
      inferences: converted.document.variables.map((token) => inference(`/tokens/${token.name}`, "high", "Resolved DESIGN.md token", preserved.id)),
      diagnostics: converted.diagnostics,
    };
  },
};
