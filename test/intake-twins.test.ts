import { describe, expect, it } from "vitest";
import {
  cssVarsDocument,
  designMdDocument,
  dtcgDocument,
  htmlSpecimenDocument,
} from "../src/adapters/intake/index.js";
import type { IRDocument, IRNode } from "../src/contracts/index.js";

function node(id: string): IRNode {
  return {
    id,
    name: "node",
    kind: "group",
    bounds: { x: 0, y: 0, width: 0, height: 0 },
    resize: { kind: "hug" },
    children: [],
    lane: "atom",
  };
}

/** The shape check the extraction plan names for every intake result. */
export function assertIRDocument(document: IRDocument): void {
  expect(document.version).toBeTruthy();
  expect(document.name).toBeTruthy();
  expect(Array.isArray(document.variables)).toBe(true);
  expect(Array.isArray(document.frames)).toBe(true);
  for (const frame of document.frames) {
    expect(frame.id).toBeTruthy();
    expect(frame.root.id).toBeTruthy();
  }
}

describe("the DTCG bytes twin", () => {
  it("reads nested token paths into a dtcg-1 document", () => {
    const { document, diagnostics } = dtcgDocument(
      JSON.stringify({
        color: {
          brand: { $value: "#fff" },
          link: { $value: "{color.brand}" },
        },
        lone: { $value: "x" },
      }),
      "tokens.json",
    );
    expect(diagnostics).toEqual([]);
    assertIRDocument(document);
    expect(document.version).toBe("dtcg-1");
    expect(document.name).toBe("tokens.json");
    expect(document.frames).toEqual([]);
    expect(document.variables).toEqual([
      expect.objectContaining({
        name: "color.brand",
        group: "color",
        value: "#fff",
      }),
      expect.objectContaining({
        name: "color.link",
        group: "color",
        value: "{color.brand}",
        alias: "color.brand",
      }),
      expect.objectContaining({ name: "lone", group: "tokens", value: "x" }),
    ]);
  });
});

describe("the CSS variables bytes twin", () => {
  it("groups by value shape and warns on nested declarations", () => {
    const { document, diagnostics } = cssVarsDocument(
      [
        "/* --commented: nope */",
        ":root {",
        "  --brand-color: #fff;",
        "  --rgb-accent: rgb(0 0 0);",
        "  --space-md: 4px;",
        "  --wide: 2rem;",
        "  --weird: nonsense;",
        "}",
        "@media (x) { :root { --nested-one: 1px; } }",
      ].join("\n"),
      "theme.css",
    );
    expect(document.version).toBe("css-vars-1");
    expect(
      document.variables.map(({ name, group }) => ({ name, group })),
    ).toEqual([
      { name: "brand.color", group: "colors" },
      { name: "rgb.accent", group: "colors" },
      { name: "space.md", group: "spacing" },
      { name: "wide", group: "spacing" },
      { name: "weird", group: "other" },
    ]);
    expect(diagnostics.map((d) => d.code)).toContain(
      "css-vars/unsupported-nested-rule",
    );
  });
});

describe("the HTML specimen bytes twin", () => {
  it("builds a group/text tree from the element nesting", () => {
    const { document } = htmlSpecimenDocument(
      '<div data-component="card"><span>A</span> Tail <p>B</p></div>',
      "Card.html",
    );
    expect(document.version).toBe("html-1");
    expect(document.variables).toEqual([]);
    expect(document.frames).toHaveLength(1);
    const frame = document.frames[0];
    expect(frame?.id).toBe("card");
    const root = frame?.root as IRNode;
    expect(root.kind).toBe("group");
    expect(root.name).toBe("div");
    expect(root.text).toBeUndefined();
    expect(root.children.map(({ kind, name }) => ({ kind, name }))).toEqual([
      { kind: "group", name: "span" },
      { kind: "text", name: "text" },
      { kind: "group", name: "p" },
    ]);
    expect(root.children[0]?.children[0]?.kind).toBe("text");
    expect(root.children[0]?.children[0]?.text).toBe("A");
    expect(root.children[1]?.text).toBe("Tail");
    expect(root.children[2]?.children[0]?.text).toBe("B");
  });
});

describe("the DESIGN.md bytes twin", () => {
  it("reads the token tables and drops the guidance sections", () => {
    const { document, diagnostics } = designMdDocument(
      [
        "---",
        "name: System",
        "colors:",
        "  brand: \"#fff\"",
        "spacing:",
        "  sm: 4px",
        "rounded:",
        "  md: 8px",
        "---",
        "",
        "## Colors",
        "Brand colors only.",
        "",
        "## Spacing",
        "Four pixel base.",
      ].join("\n"),
      "DESIGN.md",
    );
    expect(document.name).toBe("System");
    expect(document.frames).toEqual([]);
    expect(diagnostics).toEqual([]);
    expect(document.variables.map(({ name, group }) => ({ name, group }))).toEqual([
      { name: "colors.brand", group: "colors" },
      { name: "rounded.md", group: "rounded" },
      { name: "spacing.sm", group: "spacing" },
    ]);
  });

  it("warns when a document has no token tables", () => {
    const { document, diagnostics } = designMdDocument(
      "---\nname: System\n---\n\n## Guidance\nOnly prose.\n",
      "DESIGN.md",
    );
    expect(document.frames).toEqual([]);
    expect(document.variables).toEqual([]);
    expect(diagnostics.map((d) => d.code)).toContain("design-md/no-tokens");
  });
});
