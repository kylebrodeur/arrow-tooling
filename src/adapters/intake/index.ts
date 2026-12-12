/**
 * The source intake: the adapters that read design formats into the IR.
 *
 * Each adapter reads ONE format and preserves its inputs byte for byte.
 * The registry runs detection across all of them and refuses an ambiguous
 * import rather than guessing. The result is always a PROPOSAL: the IR
 * document, the preserved sources, and what was inferred.
 */
import { createIntakeRegistry } from "./registry.js";
import { cssVarsAdapter } from "./css-vars.js";
import { designMdAdapter } from "./design-md.js";
import { dtcgAdapter } from "./dtcg.js";
import { handoffBundleAdapter } from "./handoff.js";
import { htmlSpecimenAdapter } from "./html.js";

export { createIntakeRegistry } from "./registry.js";
export { inspectStaticHtml } from "./html.js";
export { cssVarsAdapter } from "./css-vars.js";
export { designMdAdapter } from "./design-md.js";
export { dtcgAdapter } from "./dtcg.js";
export { handoffBundleAdapter } from "./handoff.js";
export { htmlSpecimenAdapter } from "./html.js";
export { dtcgDocument, cssVarsDocument, htmlSpecimenDocument, designMdDocument } from "./documents.js";
import { dtcgDocument, cssVarsDocument, htmlSpecimenDocument, designMdDocument } from "./documents.js";

function fileSource(name: string, content: string, mediaType: string) {
  return { kind: "file" as const, name, mediaType, bytes: new TextEncoder().encode(content) };
}
export const dtcgSource = { read: (content: string, name = "tokens.json") => dtcgDocument(content, name), file: (name: string, content: string) => fileSource(name, content, "application/json") };
export const cssVarsSource = { read: (content: string, name = "theme.css") => cssVarsDocument(content, name), file: (name: string, content: string) => fileSource(name, content, "text/css") };
export const htmlSpecimenSource = { read: (content: string, name = "specimen.html") => htmlSpecimenDocument(content, name), file: (name: string, content: string) => fileSource(name, content, "text/html") };
export const designMdSource = { read: (content: string, name = "DESIGN.md") => designMdDocument(content, name), file: (name: string, content: string) => fileSource(name, content, "text/markdown") };
export type {
  IntakeAdapter,
  IntakeDetectionMatch,
  IntakeImportOptions,
  IntakeInference,
  IntakeInspection,
  IntakeProposal,
  IntakeRegistry,
  IntakeSource,
  PreservedSource,
} from "./types.js";

/** A registry over every built-in source adapter. */
export function createDefaultIntakeRegistry() {
  return createIntakeRegistry([
    designMdAdapter,
    dtcgAdapter,
    cssVarsAdapter,
    htmlSpecimenAdapter,
    handoffBundleAdapter,
  ]);
}
