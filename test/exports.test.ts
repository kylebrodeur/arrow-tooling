/**
 * The package export surface the extraction plan names.
 *
 * The alias loading through the package name is checked in a child node
 * process: that is the one boundary (the resolver) these tests exist to
 * exercise, and a static import cannot prove the export map is wired.
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { arrowTarget } from "../src/adapters/arrow.js";
import {
  cssVarsDocument,
  cssVarsSource,
  designMdDocument,
  designMdSource,
  dtcgDocument,
  dtcgSource,
  htmlSpecimenDocument,
  htmlSpecimenSource,
} from "../src/adapters/intake/index.js";
import {
  materializeArtifact,
  packageWorkspace,
  verifyPortableArtifact,
} from "../src/artifacts/index.js";
import {
  assertConfinedPath,
  isInside,
  isPortableTarget,
  resolveConfinedRealPath,
} from "../src/confinement.js";
import { canonicalBytes, canonicalJson } from "../src/integrity/canonical.js";
import {
  createNodeAtomicPromotionOps,
  nodeAtomicPromotionOps,
  PUBLICATION_CLEANUP_UNCERTAIN,
} from "../src/promotion.js";
import {
  diagnostic,
  validateWorkspace,
  ValidatorRegistry,
} from "../src/validators/index.js";

const execute = promisify(execFile);
const packageRoot = process.cwd();

describe("the package export map", () => {
  it("maps every public entry the extraction plan names", () => {
    const manifest = JSON.parse(
      readFileSync(`${packageRoot}/package.json`, "utf8"),
    ) as { exports: Record<string, string> };
    expect(manifest.exports).toMatchObject({
      "./ir": "./src/ir/schema.ts",
      "./adapters": "./src/adapters/index.ts",
      "./canonical": "./src/integrity/canonical.ts",
      "./integrity": "./src/integrity/index.ts",
      "./receipts": "./src/receipts/index.ts",
      "./artifacts": "./src/artifacts/index.ts",
      "./validation": "./src/validators/index.ts",
      "./confinement": "./src/confinement.ts",
      "./promotion": "./src/promotion.ts",
    });
  });

  it("resolves every alias through the package name in node", async () => {
    for (const alias of [
      "arrow-tooling/canonical",
      "arrow-tooling/validation",
      "arrow-tooling/confinement",
      "arrow-tooling/promotion",
      "arrow-tooling/artifacts",
      "arrow-tooling/adapters",
    ]) {
      const script = `import { createJiti } from "jiti"; const jiti = createJiti(process.cwd() + "/"); jiti.import(${JSON.stringify(alias)}).then(
        (loaded) => console.log("resolved", Object.keys(loaded).length),
        (error) => { console.error(String(error)); process.exit(1); },
      )`;
      const { stdout } = await execute(process.execPath, ["--input-type=module", "-e", script], {
        cwd: packageRoot,
      });
      expect(stdout, alias).toMatch(/^resolved \d+/);
    }
  });

  it("exposes the canonical and integrity surface", () => {
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    expect(canonicalBytes({ a: 1 })).toBeInstanceOf(Buffer);
  });

  it("exposes the validation surface", () => {
    expect(typeof validateWorkspace).toBe("function");
    expect(typeof ValidatorRegistry).toBe("function");
    expect(diagnostic("code", "message")).toEqual({
      code: "code",
      severity: "error",
      message: "message",
    });
  });

  it("exposes the confinement and promotion surface", () => {
    expect(isPortableTarget("src/a.ts")).toBe(true);
    expect(typeof isInside).toBe("function");
    expect(typeof assertConfinedPath).toBe("function");
    expect(typeof resolveConfinedRealPath).toBe("function");
    expect(typeof createNodeAtomicPromotionOps).toBe("function");
    expect(nodeAtomicPromotionOps).toBeTruthy();
    expect(PUBLICATION_CLEANUP_UNCERTAIN).toBe("PUBLICATION_CLEANUP_UNCERTAIN");
  });

  it("exposes the artifact and adapter surface", () => {
    expect(typeof packageWorkspace).toBe("function");
    expect(typeof materializeArtifact).toBe("function");
    expect(typeof verifyPortableArtifact).toBe("function");
    expect(typeof arrowTarget.emit).toBe("function");
    for (const source of [
      dtcgSource,
      cssVarsSource,
      htmlSpecimenSource,
      designMdSource,
    ]) {
      expect(typeof source.read).toBe("function");
    }
    for (const document of [
      dtcgDocument,
      cssVarsDocument,
      htmlSpecimenDocument,
      designMdDocument,
    ]) {
      expect(typeof document).toBe("function");
    }
  });
});
