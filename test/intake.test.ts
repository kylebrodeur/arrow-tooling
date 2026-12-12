import { describe, expect, it } from "vitest";
import {
  createIntakeRegistry,
  cssVarsAdapter,
  designMdAdapter,
  dtcgAdapter,
  handoffBundleAdapter,
  htmlSpecimenAdapter,
  type IntakeAdapter,
} from "../src/adapters/intake/index.js";
import { validatePath } from "../src/adapters/intake/zip.js";
import { canonicalJson } from "../src/integrity/canonical.js";
import {
  directorySource,
  fileSource,
  stubAdapter,
} from "./helpers/intake.js";
import { makeZip } from "./helpers/zip.js";

function tokens(proposal: { document: { variables: unknown[] } }): string[] {
  return proposal.document.variables.map((variable: { name: string }) => variable.name);
}

function frames(proposal: {
  document: { frames: Array<{ name: string; root: { name: string } }> };
}): Array<{ name: string; rootName: string }> {
  return proposal.document.frames.map((frame) => ({
    name: frame.name,
    rootName: frame.root.name,
  }));
}

describe("the intake registry", () => {
  it("refuses duplicate adapter ids", () => {
    expect(() =>
      createIntakeRegistry([
        stubAdapter("a", 0.5),
        stubAdapter("a", 0.5),
      ]),
    ).toThrow(/unique/);
  });

  it("orders detection by confidence then id", async () => {
    const registry = createIntakeRegistry([
      stubAdapter("b", 0.5),
      stubAdapter("a", 0.5),
      stubAdapter("c", 0.9),
    ]);
    const inspection = await registry.inspect(fileSource("x.txt", "x"));
    expect(inspection.matches.map((match) => match.adapterId)).toEqual([
      "c",
      "a",
      "b",
    ]);
  });

  it("isolates a throwing detector", async () => {
    const registry = createIntakeRegistry([
      stubAdapter("boom", 0.5, { throws: true }),
      stubAdapter("ok", 0.4),
    ]);
    const inspection = await registry.inspect(fileSource("x.txt", "x"));
    expect(inspection.matches.map((match) => match.adapterId)).toEqual(["ok"]);
    expect(inspection.diagnostics[0]?.code).toBe("intake/adapter-detect-failed");
  });

  it("refuses tied matches and unknown adapters", async () => {
    const registry = createIntakeRegistry([
      stubAdapter("a", 0.5),
      stubAdapter("b", 0.5),
    ]);
    await expect(
      registry.import(fileSource("x.txt", "x"), { systemId: "s" }),
    ).rejects.toThrow(/tied/);
    await expect(
      registry.import(fileSource("x.txt", "x"), {
        systemId: "s",
        adapterId: "missing",
      }),
    ).rejects.toThrow(/Unknown/);
  });

  it("imports through an explicit adapter", async () => {
    const registry = createIntakeRegistry([stubAdapter("a", null)]);
    const proposal = await registry.import(fileSource("x.txt", "x"), {
      systemId: "s",
      adapterId: "a",
    });
    expect(proposal.adapterId).toBe("a");
  });
});

describe("the DTCG adapter", () => {
  it("detects DTCG JSON", async () => {
    const match = await dtcgAdapter.detect(
      fileSource("tokens.json", '{ "a": { "$value": 1 } }'),
    );
    expect(match?.confidence).toBeCloseTo(0.9);
    expect(await dtcgAdapter.detect(fileSource("x.css", "a{}"))).toBe(null);
  });

  it("imports tokens with aliases in deterministic order", async () => {
    const proposal = await dtcgAdapter.import(
      fileSource(
        "tokens.json",
        JSON.stringify({
          color: {
            brand: { $type: "color", $value: "#fff", $description: "brand" },
            link: { $value: "{color.brand}" },
          },
          space: { sm: { $type: "dimension", $value: "4px" } },
        }),
      ),
      { systemId: "s" },
    );
    expect(tokens(proposal)).toEqual([
      "color.brand",
      "color.link",
      "space.sm",
    ]);
    const variables = proposal.document.variables as Array<{
      name: string;
      value: string;
      group: string;
    }>;
    expect(variables[0]).toMatchObject({ name: "color.brand", group: "colors" });
    expect(proposal.sources).toHaveLength(1);
    expect(proposal.inferences.map((inference) => inference.path)).toEqual([
      "/tokens/color.brand",
      "/tokens/color.link",
      "/tokens/space.sm",
    ]);
  });
});

describe("the CSS variables adapter", () => {
  it("detects custom properties", async () => {
    const match = await cssVarsAdapter.detect(
      fileSource("a.css", ":root { --brand-color: #fff; }"),
    );
    expect(match?.confidence).toBeCloseTo(0.8);
    expect(
      await cssVarsAdapter.detect(fileSource("a.css", ".a { color: red }")),
    ).toBe(null);
  });

  it("imports root custom properties and flags nested ones", async () => {
    const proposal = await cssVarsAdapter.import(
      fileSource(
        "a.css",
        [
          "/* --commented: nope */",
          ":root {",
          "  --brand-color: #fff;",
          "  --space-md: 4px;",
          "  --weird: nonsense;",
          "}",
          "@media (x) { :root { --nested-one: 1px; } }",
        ].join("\n"),
      ),
      { systemId: "s" },
    );
    expect(tokens(proposal)).toEqual(["brand.color", "space.md", "weird"]);
    const groups = (
      proposal.document.variables as Array<{ name: string; group: string }>
    ).map(({ name, group }) => ({ name, group }));
    expect(groups).toContainEqual({ name: "brand.color", group: "colors" });
    expect(groups).toContainEqual({ name: "space.md", group: "spacing" });
    expect(groups).toContainEqual({ name: "weird", group: "other" });
    expect(proposal.diagnostics.map((d) => d.code)).toContain(
      "css-vars/unsupported-nested-rule",
    );
  });
});

describe("the HTML specimen adapter", () => {
  it("detects a specimen", async () => {
    const match = await htmlSpecimenAdapter.detect(
      fileSource("a.html", '<div data-component="card"></div>'),
    );
    expect(match?.confidence).toBeCloseTo(0.75);
  });

  it("imports a safe static specimen as a frame", async () => {
    const proposal = await htmlSpecimenAdapter.import(
      fileSource("Card.html", '<div data-component="card">Hello</div>'),
      { systemId: "s" },
    );
    expect(frames(proposal)).toEqual([
      { name: "card", rootName: "div" },
    ]);
    const root = proposal.document.frames[0]?.root as {
      kind: string;
      text?: string;
      children: Array<{ kind: string; text?: string }>;
    };
    expect(root.kind).toBe("group");
    expect(root.text).toBeUndefined();
    expect(root.children).toEqual([
      expect.objectContaining({ kind: "text", text: "Hello" }),
    ]);
  });

  it("refuses active content", async () => {
    const proposal = await htmlSpecimenAdapter.import(
      fileSource("a.html", '<div data-component="card"><script></script></div>'),
      { systemId: "s" },
    );
    expect(proposal.document.frames).toEqual([]);
    expect(proposal.diagnostics.map((d) => d.code)).toContain(
      "html-specimen/unsafe-content",
    );
  });
});

describe("the design markdown adapter", () => {
  it("detects DESIGN.md", async () => {
    const match = await designMdAdapter.detect(
      fileSource("DESIGN.md", "---\nname: System\n---\n\n## Colors\n"),
    );
    expect(match?.confidence).toBeCloseTo(0.95);
  });

  it("imports sections, tokens and narrative", async () => {
    const proposal = await designMdAdapter.import(
      fileSource(
        "DESIGN.md",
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
          "Narrative line.",
          "",
          "## Colors",
          "Brand colors only.",
          "",
          "## Spacing",
          "Four pixel base.",
        ].join("\n"),
      ),
      { systemId: "s" },
    );
    expect(proposal.document.name).toBe("System");
    expect(tokens(proposal)).toEqual(["colors.brand", "rounded.md", "spacing.sm"]);
    expect(proposal.document.notes).toBe("Narrative line.");
    // Guidance sections are not IR: they carry no tokens and become no frames.
    expect(frames(proposal)).toEqual([]);
    expect(proposal.diagnostics).toEqual([]);
  });

  it("warns when a document has no token tables", async () => {
    const proposal = await designMdAdapter.import(
      fileSource("DESIGN.md", "---\nname: System\n---\n\n## Colors\nProse.\n"),
      { systemId: "s" },
    );
    expect(tokens(proposal)).toEqual([]);
    expect(frames(proposal)).toEqual([]);
    expect(proposal.diagnostics.map((d) => d.code)).toContain(
      "design-md/no-tokens",
    );
  });
});

describe("the handoff bundle adapter", () => {
  const bundle = {
    "_ds_manifest.json": JSON.stringify({ homepage: "cards/home.html" }),
    "tokens.css": ":root { --brand-color: #fff; }",
    "cards/home.html": '<div data-component="home">Home</div>',
    "cards/bad.html": '<div @dsCard name="Bad"><script></script></div>',
    "assets/logo.svg": "<svg></svg>",
    "README.md": "Handoff notes.",
  };

  it("detects a directory bundle", async () => {
    const match = await handoffBundleAdapter.detect(directorySource(bundle));
    expect(match?.confidence).toBe(1);
  });

  it("imports a directory bundle into one IR document", async () => {
    const proposal = await handoffBundleAdapter.import(
      directorySource(bundle),
      { systemId: "s" },
    );
    expect(tokens(proposal)).toEqual(["brand.color"]);
    expect(frames(proposal)).toEqual([{ name: "home", rootName: "div" }]);
    expect(
      proposal.document.variables.every(
        (variable: { value: string }) => variable.value !== undefined,
      ),
    ).toBe(true);
    expect(proposal.diagnostics.map((d) => d.code)).toEqual(
      expect.arrayContaining([
        "handoff/invalid-card",
        "handoff/valid-card-summary",
      ]),
    );
  });

  it("imports a ZIP bundle", async () => {
    const proposal = await handoffBundleAdapter.import(
      {
        kind: "file",
        name: "bundle.zip",
        mediaType: "application/zip",
        bytes: makeZip({
          "tokens.css": ":root { --brand-color: #fff; }",
        }),
      },
      { systemId: "s" },
    );
    expect(tokens(proposal)).toEqual(["brand.color"]);
  });

  it("refuses a ZIP with a traversal path", async () => {
    await expect(
      handoffBundleAdapter.import(
        {
          kind: "file",
          name: "bundle.zip",
          mediaType: "application/zip",
          bytes: makeZip({ "../evil.txt": "x" }),
        },
        { systemId: "s" },
      ),
    ).rejects.toThrow(/Unsafe ZIP path/);
  });

  it("warns on a missing manifest target", async () => {
    const proposal = await handoffBundleAdapter.import(
      directorySource({
        "_ds_manifest.json": JSON.stringify({ homepage: "cards/missing.html" }),
      }),
      { systemId: "s" },
    );
    expect(proposal.diagnostics.map((d) => d.code)).toContain(
      "handoff/missing-manifest-target",
    );
  });
});

describe("the ZIP path confinement", () => {
  it("refuses dot, empty and trailing segments", () => {
    for (const path of ["a/./b", "a//b", "a/", "./a", "a/..", ""]) {
      expect(() => validatePath(path), path).toThrow(/Unsafe ZIP path/);
    }
  });

  it("accepts a plain portable path", () => {
    expect(validatePath("cards/home.html")).toBe("cards/home.html");
  });
});

describe("the adapters as IR producers", () => {
  it("produces documents that canonicalize deterministically", async () => {
    const adapters: IntakeAdapter[] = [
      dtcgAdapter,
      cssVarsAdapter,
      htmlSpecimenAdapter,
      designMdAdapter,
    ];
    const sources = [
      fileSource("tokens.json", '{ "a": { "$value": 1 } }'),
      fileSource("a.css", ":root { --brand-color: #fff; }"),
      fileSource("a.html", '<div data-component="card">Hi</div>'),
      fileSource("DESIGN.md", "---\nname: System\n---\n\n## Colors\n"),
    ];
    for (const [index, adapter] of adapters.entries()) {
      const source = sources[index];
      if (!source) continue;
      const first = await adapter.import(source, { systemId: "s" });
      const second = await adapter.import(source, { systemId: "s" });
      expect(canonicalJson(first.document as never)).toBe(
        canonicalJson(second.document as never),
      );
    }
  });
});
