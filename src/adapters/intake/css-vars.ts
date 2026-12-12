/** The CSS custom properties source adapter. Nested declarations are reported
 * and preserved as source bytes rather than silently normalized. */
import { cssVarsDocument } from "./documents.js";
import { decoder, groupFor, inference, preserve } from "./common.js";
import type { IntakeAdapter } from "./types.js";

export interface ParsedVariables {
  tokens: Array<{ name: string; value: string }>;
  nestedVariable: boolean;
}

export function parseVariables(content: string): ParsedVariables {
  const stripped = content.replace(/\/\*[\s\S]*?\*\//g, "");
  const tokens: Array<{ name: string; value: string }> = [];
  let depth = 0;
  let nestedVariable = false;
  let start = 0;
  for (let index = 0; index < stripped.length; index += 1) {
    const character = stripped[index];
    if (character === "{") { depth += 1; start = index + 1; }
    else if (character === "}") { depth -= 1; start = index + 1; }
    else if (character === ";") {
      const match = /^--([a-z0-9-]+)\s*:\s*([\s\S]+)$/i.exec(stripped.slice(start, index).trim());
      if (match && depth === 1) tokens.push({ name: match[1] as string, value: (match[2] as string).trim() });
      else if (match && depth > 1) nestedVariable = true;
      start = index + 1;
    }
  }
  return { tokens, nestedVariable };
}

export const cssVarsAdapter: IntakeAdapter = {
  id: "css-vars",
  formats: ["CSS custom properties"],
  async detect(source) {
    if (source.kind !== "file" || !/\.css$/i.test(source.name)) return null;
    return /--[a-z0-9-]+\s*:/i.test(decoder.decode(source.bytes))
      ? { confidence: 0.8, reason: "CSS contains custom properties" }
      : null;
  },
  async import(source, options) {
    if (source.kind !== "file") throw new TypeError("CSS variable intake requires a file");
    const preserved = preserve(source.name, source.bytes, source.mediaType);
    const converted = cssVarsDocument(decoder.decode(source.bytes), source.name);
    for (const token of converted.document.variables) {
      if (token.type === "color" || token.type === "dimension") token.group = groupFor(token.type);
    }
    converted.document.variables.sort((a, b) => a.name.localeCompare(b.name));
    return {
      adapterId: "css-vars",
      document: converted.document,
      sources: [preserved],
      inferences: converted.document.variables.map((token) => inference(`/tokens/${token.name}`, "medium", "CSS custom-property name normalized to a token name", preserved.id)),
      diagnostics: converted.diagnostics,
    };
  },
};
