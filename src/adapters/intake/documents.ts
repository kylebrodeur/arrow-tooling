import type { Diagnostic, IRDocument, IRNode } from "../../contracts/index.js";
import { parseVariables } from "./css-vars.js";
import { diagnostic, sourceGroup, tokenType, variable } from "./common.js";

export interface SourceDocument {
  document: IRDocument;
  diagnostics: Diagnostic[];
}

export function dtcgDocument(content: string, name = "tokens.json"): SourceDocument {
  const document: IRDocument = { version: "dtcg-1", name, variables: [], frames: [] };
  const collect = (value: unknown, path: string[]): void => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const entry = value as Record<string, unknown>;
    if ("$value" in entry && path.length > 0) {
      const tokenName = path.join(".");
      const tokenValue = entry.$value;
      const alias = typeof tokenValue === "string" ? /^\{([^}]+)\}$/.exec(tokenValue)?.[1] : undefined;
      const built = variable({ name: tokenName, value: tokenValue, hint: typeof entry.$type === "string" ? entry.$type : undefined, ...(alias ? { alias } : {}) });
      built.group = path.length > 1 ? path[0] ?? "tokens" : "tokens";
      built.type = tokenType(tokenValue, typeof entry.$type === "string" ? entry.$type : undefined);
      document.variables.push(built);
      return;
    }
    for (const key of Object.keys(entry).filter((key) => !key.startsWith("$")).sort()) collect(entry[key], [...path, key]);
  };
  collect(JSON.parse(content), []);
  document.variables.sort((a, b) => a.name.localeCompare(b.name));
  return { document, diagnostics: [] };
}

export function cssVarsDocument(content: string, name = "theme.css"): SourceDocument {
  const parsed = parseVariables(content);
  const document: IRDocument = { version: "css-vars-1", name, variables: [], frames: [] };
  for (const { name: tokenName, value } of parsed.tokens) {
    const normalized = tokenName.replaceAll("-", ".");
    document.variables.push({ name: normalized, group: sourceGroup(normalized, value), value, type: tokenType(value) });
  }
  const diagnostics = parsed.nestedVariable
    ? [diagnostic("warning", "css-vars/unsupported-nested-rule", "Nested CSS custom properties were preserved but not normalized")]
    : [];
  return { document, diagnostics };
}

function htmlNode(element: Element, id: string): IRNode {
  const children: IRNode[] = [];
  for (const child of element.childNodes) {
    if (child.nodeType === 1) children.push(htmlNode(child as Element, `${id}-${children.length}`));
    else if (child.textContent?.trim()) {
      children.push({ id: `${id}-${children.length}`, name: "text", kind: "text", bounds: { x: 0, y: 0, width: 0, height: 0 }, resize: { kind: "hug" }, children: [], lane: "atom", text: child.textContent.trim() });
    }
  }
  return { id, name: element.tagName.toLowerCase(), kind: "group", bounds: { x: 0, y: 0, width: 0, height: 0 }, resize: { kind: "hug" }, children, lane: "atom" };
}

export function htmlSpecimenDocument(content: string, name = "specimen.html"): SourceDocument {
  const document: IRDocument = { version: "html-1", name, variables: [], frames: [] };
  const diagnostics: Diagnostic[] = [];
  if (/<\s*(?:script|iframe|object|embed)\b/i.test(content) || /\son[a-z]+\s*=/i.test(content) || /(?:javascript|vbscript|data)\s*:/i.test(content)) {
    diagnostics.push(diagnostic("error", "html-specimen/unsafe-content", `Unsafe active content in ${name}`, name));
    return { document, diagnostics };
  }
  const opening = /<([a-z][a-z0-9-]*)\b([^>]*)>/i.exec(content);
  const annotated = /<!--\s*@dsCard\b([\s\S]*?)-->/i.test(content);
  const id = opening?.[2]?.match(/\bdata-component\s*=\s*["']([a-z][a-z0-9-]*)["']/i)?.[1] ?? (annotated ? name.replace(/\.html?$/i, "").toLowerCase().replace(/[^a-z0-9]+/g, "-") : undefined);
  if (!opening || !id) {
    diagnostics.push(diagnostic("warning", "html-specimen/unrecognized", `No static data-component specimen found in ${name}`, name));
    return { document, diagnostics };
  }
  const parsed = new DOMParser().parseFromString(content, "text/html");
  const root = parsed.body.firstElementChild;
  if (root) document.frames.push({ id, name: id, states: [""], transitions: [], root: htmlNode(root, `${id}-root`) });
  return { document, diagnostics };
}

export function designMdDocument(content: string, name = "DESIGN.md"): SourceDocument {
  const document: IRDocument = { version: "design-md-1", name, variables: [], frames: [] };
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(content)?.[1];
  if (frontmatter) {
    let group = "";
    for (const line of frontmatter.split(/\r?\n/)) {
      if (/^\s/.test(line)) {
        const entry = /^(\S[^:]*):\s*(.*)$/.exec(line.trim());
        if (!entry || !group) continue;
        const value = (entry[2] ?? "").trim().replace(/^(["'])(.*)\1$/, "$2");
        const built = variable({ name: `${group}.${entry[1]?.trim() ?? ""}`, value });
        built.group = group;
        document.variables.push(built);
      } else {
        const field = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/.exec(line);
        group = field && ["colors", "spacing", "rounded"].includes(field[1] ?? "") ? field[1] ?? "" : "";
        if (field?.[1] === "name") document.name = (field[2] ?? "").trim().replace(/^(["'])(.*)\1$/, "$2");
      }
    }
  }
  const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
  const firstSection = body.search(/^##\s+/m);
  document.notes = body.slice(0, firstSection < 0 ? undefined : firstSection).trim();
  document.variables.sort((a, b) => a.name.localeCompare(b.name));
  const diagnostics = document.variables.length === 0 ? [diagnostic("warning", "design-md/no-tokens", "No design token tables found")] : [];
  return { document, diagnostics };
}
