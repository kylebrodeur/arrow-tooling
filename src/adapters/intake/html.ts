/**
 * The static HTML specimen source adapter.
 *
 * A specimen is one static element with an identity: a `data-component`
 * attribute, or a `@dsCard` annotation. Active content is refused rather
 * than sanitized, because a specimen that runs code is not a specimen.
 */
import { htmlSpecimenDocument } from "./documents.js";
import {
  decoder,
  diagnostic,
  emptyDocument,
  inference,
  preserve,
} from "./common.js";
import type { IntakeAdapter, PreservedSource } from "./types.js";
import type { Diagnostic, IRFrame } from "../../contracts/index.js";

const unsafeContent =
  /<\s*(?:script|iframe|object|embed)\b/i;
const unsafeHandler = /\son[a-z]+\s*=/i;
const unsafeUrl = /(?:javascript|vbscript|data)\s*:/i;

/** Inspect one preserved HTML file as a static specimen. */
export function inspectStaticHtml(source: PreservedSource): {
  frame: IRFrame | null;
  diagnostics: Diagnostic[];
} {
  const content = decoder.decode(source.bytes);
  if (
    unsafeContent.test(content) ||
    unsafeHandler.test(content) ||
    unsafeUrl.test(content)
  )
    return {
      frame: null,
      diagnostics: [
        diagnostic(
          "error",
          "html-specimen/unsafe-content",
          `Unsafe active content in ${source.name}`,
          source.name,
        ),
      ],
    };
  const opening = /<([a-z][a-z0-9-]*)\b([^>]*)>/i.exec(content);
  const annotated = /<!--\s*@dsCard\b([\s\S]*?)-->/i.exec(content)?.[1];
  const annotatedName = annotated
    ? /\bname\s*=\s*["']([^"']+)["']/i.exec(annotated)?.[1]
    : undefined;
  const dataComponent = opening
    ? /\bdata-component\s*=\s*["']([a-z][a-z0-9-]*)["']/i.exec(opening[2] as string)?.[1]
    : undefined;
  const id =
    dataComponent ??
    (annotated
      ? (source.name
          .split("/")
          .at(-1)
          ?.replace(/\.html?$/i, "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-") ?? "")
      : undefined);
  if (!opening || !id)
    return {
      frame: null,
      diagnostics: [
        diagnostic(
          "warning",
          "html-specimen/unrecognized",
          `No static data-component specimen found in ${source.name}`,
          source.name,
        ),
      ],
    };
  const converted = htmlSpecimenDocument(content, source.name);
  const frame = converted.document.frames[0] ?? null;
  if (frame) {
    frame.name = annotatedName ?? id;
    return { frame, diagnostics: [] };
  }
  return { frame: null, diagnostics: converted.diagnostics };
}

/** The static HTML specimen source adapter. */
export const htmlSpecimenAdapter: IntakeAdapter = {
  id: "html-specimen",
  formats: ["static HTML specimen"],
  async detect(source) {
    if (source.kind !== "file" || !/\.html?$/i.test(source.name)) return null;
    return /(?:data-component\s*=|@dsCard\b)/i.test(decoder.decode(source.bytes))
      ? { confidence: 0.75, reason: "HTML contains a data-component specimen" }
      : null;
  },
  async import(source, options) {
    if (source.kind !== "file")
      throw new TypeError("HTML specimen intake requires a file");
    const preserved = preserve(source.name, source.bytes, source.mediaType);
    const inspected = inspectStaticHtml(preserved);
    const document = emptyDocument(options.systemId);
    if (inspected.frame) document.frames = [inspected.frame];
    return {
      adapterId: "html-specimen",
      document,
      sources: [preserved],
      inferences: document.frames.map((frame) =>
        inference(
          `/frames/${frame.id}`,
          "medium",
          "Recognized safe static HTML specimen",
          preserved.id,
        ),
      ),
      diagnostics: inspected.diagnostics,
    };
  },
};
