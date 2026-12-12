import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createArrowTemplateValidator,
  createBrowserColdLoadValidator,
  createImportBoundariesValidator,
  createOrphanedCssValidator,
  createSelectorScopeValidator,
  validateWorkspace,
  ValidatorRegistry,
  type BrowserProbe,
  type ValidationContext,
} from "../src/validators/index.js";

let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "arrow-tooling-validators-"));
  await mkdir(join(root, "app"), { recursive: true });
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(
    join(root, "app", "index.html"),
    '<html><body><script type="module" src="./main.js"></script></body></html>',
  );
  await writeFile(join(root, "app", "main.js"), 'import "./style.css";\n');
  await writeFile(join(root, "app", "style.css"), ".scoped-a { color: red }\n");
  await writeFile(join(root, "app", "orphan.css"), ".scoped-b { color: blue }\n");
  await writeFile(join(root, "src", "index.ts"), 'import "forbidden/pkg";\n');
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

function context(overrides: Partial<ValidationContext> = {}): ValidationContext {
  return {
    root,
    preview: {
      async start(input) {
        return {
          url: "http://127.0.0.1:1/",
          async close() {},
          ...input,
        } as never;
      },
    },
    ...overrides,
  };
}

describe("the validator registry", () => {
  it("refuses duplicate and unnamed validators", () => {
    const registry = new ValidatorRegistry();
    const definition = createArrowTemplateValidator({
      appRoot: "app",
      entryHtml: "index.html",
      entryModule: "main.js",
    });
    registry.register(definition);
    expect(() => registry.register(definition)).toThrow(/already registered/);
    expect(() =>
      registry.register({
        ...definition,
        id: "not-namespaced",
      } as never),
    ).toThrow(/namespaced/);
  });

  it("refuses an open configuration schema", () => {
    const registry = new ValidatorRegistry();
    expect(() =>
      registry.register({
        id: "validator:ns/open",
        configurationSchema: {
          type: "object",
          properties: { a: { type: "string" } },
        },
        configuration: { a: "b" },
        validate: async () => [],
      }),
    ).toThrow(/additionalProperties/);
  });

  it("isolates a throwing validator", async () => {
    const registry = new ValidatorRegistry();
    registry.register({
      id: "validator:ns/throws",
      configurationSchema: {
        type: "object",
        additionalProperties: false,
        properties: {},
      },
      configuration: {},
      validate: async () => {
        throw new Error("boom");
      },
    });
    registry.register({
      id: "validator:ns/ok",
      configurationSchema: {
        type: "object",
        additionalProperties: false,
        properties: {},
      },
      configuration: {},
      validate: async () => [
        { code: "found", severity: "error", message: "real finding" },
      ],
    });
    const report = await validateWorkspace({
      root,
      references: ["validator:ns/throws", "validator:ns/ok"],
      registry,
      preview: context().preview,
    });
    expect(report.ok).toBe(false);
    expect(report.diagnostics.map((d) => d.code).sort()).toEqual([
      "found",
      "validator-exception",
    ]);
  });

  it("orders diagnostics stably", async () => {
    const registry = new ValidatorRegistry();
    registry.register({
      id: "validator:ns/order",
      configurationSchema: {
        type: "object",
        additionalProperties: false,
        properties: {},
      },
      configuration: {},
      validate: async () => [
        { code: "b", severity: "error", message: "second", path: "b.ts" },
        { code: "a", severity: "error", message: "first", path: "a.ts" },
      ],
    });
    const report = await validateWorkspace({
      root,
      references: ["validator:ns/order"],
      registry,
      preview: context().preview,
    });
    expect(report.diagnostics.map((d) => d.path)).toEqual(["a.ts", "b.ts"]);
  });

  it("reports unknown validators", async () => {
    const report = await validateWorkspace({
      root,
      references: ["validator:ns/missing"],
      registry: new ValidatorRegistry(),
      preview: context().preview,
    });
    expect(report.ok).toBe(false);
    expect(report.diagnostics.map((d) => d.code)).toContain("unknown-validator");
  });
});

describe("the neutral validator factories", () => {
  it("checks the arrow template entry", async () => {
    await writeFile(
      join(root, "app", "bad.html"),
      "<html><body></body></html>",
    );
    const definition = createArrowTemplateValidator({
      appRoot: "app",
      entryHtml: "bad.html",
      entryModule: "main.js",
    });
    const diagnostics = await definition.validate(context(), definition.configuration);
    expect(diagnostics.map((d) => d.code)).toContain("invalid-module-script");
  });

  it("finds orphaned stylesheets", async () => {
    const definition = createOrphanedCssValidator({
      sourceRoots: ["app"],
      selectorScope: ".scoped",
    });
    const diagnostics = await definition.validate(context(), definition.configuration);
    expect(diagnostics.map((d) => d.code)).toContain("orphaned-css");
    expect(
      diagnostics.find((d) => d.code === "orphaned-css")?.path,
    ).toBe("app/orphan.css");
  });

  it("finds selectors outside the scope", async () => {
    await writeFile(join(root, "app", "wide.css"), ".wide { color: red }\n");
    const definition = createSelectorScopeValidator({
      sourceRoots: ["app"],
      selectorScope: ".scoped",
    });
    const diagnostics = await definition.validate(context(), definition.configuration);
    expect(diagnostics.map((d) => d.code)).toContain("selector-outside-scope");
  });

  it("finds forbidden imports", async () => {
    const definition = createImportBoundariesValidator({
      packageRoots: ["src"],
      denyImports: ["forbidden/*"],
    });
    const diagnostics = await definition.validate(context(), definition.configuration);
    expect(diagnostics.map((d) => d.code)).toContain("forbidden-import");
  });

  it("validates a cold load through an injected browser", async () => {
    const seen: string[] = [];
    const browserProbe = async (): Promise<BrowserProbe> => ({
      async inspect(url) {
        seen.push(url);
        return { errors: [], computedStyles: { "#a\0color": "red" }, ready: true };
      },
      async close() {},
    });
    const definition = createBrowserColdLoadValidator(
      {
        appPath: "app",
        route: "/route",
        readySelector: "#ready",
        computedStyles: [
          { selector: "#a", property: "color", value: "red" },
          { selector: "#a", property: "color", value: "blue" },
        ],
      },
      { browserProbe },
    );
    const diagnostics = await definition.validate(context(), definition.configuration);
    expect(seen[0]).toContain("/route");
    expect(diagnostics.map((d) => d.code)).toContain("computed-style-mismatch");
  });

  it("refuses a cold load without an injected browser", async () => {
    const definition = createBrowserColdLoadValidator({
      appPath: "app",
      readySelector: "#ready",
      computedStyles: [],
    });
    await expect(
      definition.validate(context(), definition.configuration),
    ).rejects.toThrow(/browser/i);
  });
});
