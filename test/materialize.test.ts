import { mkdtemp, rm, symlink, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256 } from "../src/integrity/index.js";
import { materializeArtifacts } from "../src/artifacts/materialize.js";

const encoder = new TextEncoder();

let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "arrow-tooling-materialize-"));
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(root, "src", "a.txt"), encoder.encode("alpha"));
  await writeFile(join(root, "src", "b.txt"), encoder.encode("beta"));
  await symlink(
    join(root, "src", "a.txt"),
    join(root, "src", "escape.txt"),
  );
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const resource = {
  provenanceId: "sha256:res" as const,
  kind: "recipe" as const,
  id: "r",
  version: "1",
};

describe("artifact materialization", () => {
  it("materializes declared contributor files", async () => {
    const result = await materializeArtifacts(
      {
        schemaVersion: 1,
        artifacts: [
          {
            target: "out.txt",
            integrity: sha256("alphabeta"),
            ownership: "managed",
            contributors: [
              { resource, sourcePath: "src/a.txt", integrity: sha256("alpha") },
              { resource, sourcePath: "src/b.txt", integrity: sha256("beta") },
            ],
          },
        ],
      },
      { sourceRoots: new Map([[resource.provenanceId, root]]) },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(new TextDecoder().decode(result.artifacts[0]?.bytes)).toBe("alphabeta");
  });

  it("refuses a symlink source", async () => {
    const result = await materializeArtifacts(
      {
        schemaVersion: 1,
        artifacts: [
          {
            target: "out.txt",
            integrity: sha256("x"),
            ownership: "managed",
            contributors: [
              {
                resource,
                sourcePath: "src/escape.txt",
                integrity: sha256("alpha"),
              },
            ],
          },
        ],
      },
      { sourceRoots: new Map([[resource.provenanceId, root]]) },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((d) => d.code)).toContain("source-not-regular");
  });

  it("refuses a source path that escapes its root", async () => {
    const result = await materializeArtifacts(
      {
        schemaVersion: 1,
        artifacts: [
          {
            target: "out.txt",
            integrity: sha256("x"),
            ownership: "managed",
            contributors: [
              { resource, sourcePath: "../outside.txt", integrity: sha256("x") },
            ],
          },
        ],
      },
      { sourceRoots: new Map([[resource.provenanceId, root]]) },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((d) => d.code)).toContain("source-path-escape");
  });

  it("refuses bytes that do not match the contributor integrity", async () => {
    const result = await materializeArtifacts(
      {
        schemaVersion: 1,
        artifacts: [
          {
            target: "out.txt",
            integrity: sha256("alphabeta"),
            ownership: "managed",
            contributors: [
              {
                resource,
                sourcePath: "src/a.txt",
                integrity: sha256("tampered"),
              },
              { resource, sourcePath: "src/b.txt", integrity: sha256("beta") },
            ],
          },
        ],
      },
      { sourceRoots: new Map([[resource.provenanceId, root]]) },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((d) => d.code)).toContain(
      "source-integrity-mismatch",
    );
  });

  it("refuses a contributor whose resource has no source root", async () => {
    const result = await materializeArtifacts(
      {
        schemaVersion: 1,
        artifacts: [
          {
            target: "out.txt",
            integrity: sha256("x"),
            ownership: "managed",
            contributors: [
              { resource, sourcePath: "src/a.txt", integrity: sha256("alpha") },
            ],
          },
        ],
      },
      { sourceRoots: new Map() },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((d) => d.code)).toContain("missing-source-root");
  });

  it("refuses an artifact with no contributors", async () => {
    const result = await materializeArtifacts(
      {
        schemaVersion: 1,
        artifacts: [
          {
            target: "out.txt",
            integrity: sha256(""),
            ownership: "managed",
            contributors: [],
          },
        ],
      },
      { sourceRoots: new Map([[resource.provenanceId, root]]) },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.map((d) => d.code)).toContain(
      "artifact-has-no-contributors",
    );
  });
});
