/**
 * Workspace packaging and artifact ports.
 */
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  materializeArtifact,
  packageWorkspace,
  verifyPortableArtifact,
} from "../src/artifacts/index.js";
import type {
  GenerationReceipt,
  PortableArtifactManifest,
  TargetRevision,
} from "../src/contracts/index.js";
import { sha256 } from "../src/integrity/index.js";
import { verifyReceiptRevision } from "../src/receipts/index.js";
import { KIT_VERSION, planFor, type ArtifactFileInput } from "./helpers/artifact.js";
import { codes } from "./helpers/report.js";

let root: string;
let workspace: string;

const standardFiles: ArtifactFileInput[] = [
  { target: "gen/a.txt", content: "alpha", ownership: "managed" },
  { target: "own/b.txt", content: "beta", ownership: "project" },
];

async function packageStandard(
  output = join(root, "out"),
  files: ArtifactFileInput[] = standardFiles,
): Promise<PortableArtifactManifest> {
  const { plan, lock } = planFor(files);
  return packageWorkspace({
    root: workspace,
    outputDirectory: output,
    plan,
    lock,
    kitVersion: KIT_VERSION,
  });
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "arrow-tooling-artifacts-")));
  workspace = join(root, "ws");
  await mkdir(join(workspace, "gen"), { recursive: true });
  await mkdir(join(workspace, "own"), { recursive: true });
  await writeFile(join(workspace, "gen", "a.txt"), "alpha");
  await writeFile(join(workspace, "own", "b.txt"), "beta");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("workspace packaging", () => {
  it("packages the same workspace to the same artifact integrity", async () => {
    const first = await packageStandard(join(root, "out-1"));
    const second = await packageStandard(join(root, "out-2"));
    expect(second.artifactIntegrity).toBe(first.artifactIntegrity);
    expect(first.files.map((file) => file.path)).toEqual([
      "gen/a.txt",
      "own/b.txt",
    ]);
    await expect(
      verifyPortableArtifact(join(root, "out-1")),
    ).resolves.toMatchObject({ ok: true });
  });

  it("writes manifest.json last", async () => {
    const order: string[] = [];
    const { plan, lock } = planFor(standardFiles);
    await packageWorkspace({
      root: workspace,
      outputDirectory: join(root, "out"),
      plan,
      lock,
      kitVersion: KIT_VERSION,
      promotionOps: {
        async promoteFileNoReplace(source: string) {
          order.push(source);
          return { kind: "renamed" };
        },
      },
    });
    expect(order.at(-1)).toMatch(/manifest\.json$/);
    expect(
      order.some((path) => path.endsWith(join("files", "gen", "a.txt"))),
    ).toBe(true);
  });

  it("records a project-owned observation without rewriting it", async () => {
    const { plan, lock } = planFor([
      { target: "gen/a.txt", content: "alpha", ownership: "managed" },
      {
        target: "own/b.txt",
        content: "beta",
        ownership: "project",
        plannedIntegrity: sha256("planned"),
      },
    ]);
    await packageWorkspace({
      root: workspace,
      outputDirectory: join(root, "out"),
      plan,
      lock,
      kitVersion: KIT_VERSION,
    });
    await expect(
      verifyPortableArtifact(join(root, "out")),
    ).resolves.toMatchObject({ ok: true });
    const manifest = JSON.parse(
      await readFile(join(root, "out", "manifest.json"), "utf8"),
    ) as PortableArtifactManifest;
    expect(
      manifest.files.find((file) => file.path === "own/b.txt")?.integrity,
    ).toBe(sha256("beta"));
    const receipt = JSON.parse(
      await readFile(join(root, "out", "metadata", "generation.json"), "utf8"),
    ) as GenerationReceipt;
    const recorded = receipt.artifacts.find(
      (artifact) => artifact.target === "own/b.txt",
    );
    expect(recorded?.observedIntegrity).toBe(sha256("beta"));
    expect(recorded?.plannedIntegrity).toBe(sha256("planned"));
    expect(await readFile(join(workspace, "own", "b.txt"), "utf8")).toBe("beta");
  });

  it("refuses managed drift between the plan and the workspace", async () => {
    const { plan, lock } = planFor([
      {
        target: "gen/a.txt",
        content: "alpha",
        ownership: "managed",
        plannedIntegrity: sha256("planned"),
      },
    ]);
    await expect(
      packageWorkspace({
        root: workspace,
        outputDirectory: join(root, "out"),
        plan,
        lock,
        kitVersion: KIT_VERSION,
      }),
    ).rejects.toThrow(/drift/i);
  });

  it("packages only declared targets", async () => {
    await writeFile(join(workspace, "extra.txt"), "extra");
    await packageStandard();
    await expect(
      verifyPortableArtifact(join(root, "out")),
    ).resolves.toMatchObject({ ok: true });
  });

  it("refuses a flipped carried byte", async () => {
    await packageStandard();
    await writeFile(join(root, "out", "files", "gen", "a.txt"), "alphb");
    const report = await verifyPortableArtifact(join(root, "out"));
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("artifact-file-integrity-mismatch");
  });

  it("refuses a mutated manifest field", async () => {
    await packageStandard();
    const manifestPath = join(root, "out", "manifest.json");
    const manifest = JSON.parse(
      await readFile(manifestPath, "utf8"),
    ) as PortableArtifactManifest;
    await writeFile(
      manifestPath,
      JSON.stringify({ ...manifest, kitVersion: "0.0.0" }),
    );
    const report = await verifyPortableArtifact(join(root, "out"));
    expect(report.ok).toBe(false);
  });
});

describe("artifact ports", () => {
  it("materializes into a fresh destination and returns the port record", async () => {
    await packageStandard();
    const result = await materializeArtifact({
      artifactRoot: join(root, "out"),
      destination: join(root, "dest"),
      expectedRevision: "absent",
    });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    expect(await readFile(join(root, "dest", "gen", "a.txt"), "utf8")).toBe(
      "alpha",
    );
    expect(await readFile(join(root, "dest", "own", "b.txt"), "utf8")).toBe(
      "beta",
    );
    const record = JSON.parse(
      await readFile(join(root, "dest", "metadata", "generation.json"), "utf8"),
    ) as GenerationReceipt;
    expect(verifyReceiptRevision(record)).toBe(true);
    if (!result.ok) return;
    expect(result.revision).toBe(record.revision);
    expect(result.receipt.revision).toBe(record.revision);
    expect(result.written).toContain("metadata/generation.json");
  });

  it("writes nothing when the expected revision does not match", async () => {
    await packageStandard();
    const expectedRevision: TargetRevision = `sha256:${"0".repeat(64)}`;
    const result = await materializeArtifact({
      artifactRoot: join(root, "out"),
      destination: join(root, "dest"),
      expectedRevision,
    });
    expect(result.ok).toBe(false);
    expect(codes({ ok: false, diagnostics: result.diagnostics })).toContain(
      "revision-mismatch",
    );
    await expect(
      readFile(join(root, "dest", "gen", "a.txt")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("chains a second port against the recorded revision", async () => {
    await packageStandard();
    const first = await materializeArtifact({
      artifactRoot: join(root, "out"),
      destination: join(root, "dest"),
    });
    if (!first.ok) throw new Error("first port failed");
    await writeFile(join(workspace, "gen", "a.txt"), "alpha-2");
    await packageStandard(join(root, "out-2"), [
      { target: "gen/a.txt", content: "alpha-2", ownership: "managed" },
      { target: "own/b.txt", content: "beta", ownership: "project" },
    ]);
    const second = await materializeArtifact({
      artifactRoot: join(root, "out-2"),
      destination: join(root, "dest"),
      expectedRevision: first.revision,
    });
    expect(second.ok).toBe(true);
    expect(await readFile(join(root, "dest", "gen", "a.txt"), "utf8")).toBe(
      "alpha-2",
    );
  });

  it("refuses to overwrite project-owned destination bytes", async () => {
    await packageStandard();
    const first = await materializeArtifact({
      artifactRoot: join(root, "out"),
      destination: join(root, "dest"),
    });
    if (!first.ok) throw new Error("first port failed");
    await writeFile(join(root, "dest", "own", "b.txt"), "user-edit");
    const second = await materializeArtifact({
      artifactRoot: join(root, "out"),
      destination: join(root, "dest"),
      expectedRevision: first.revision,
    });
    expect(second.ok).toBe(false);
    expect(codes({ ok: false, diagnostics: second.diagnostics })).toContain(
      "project-overwrite-refused",
    );
  });

  it("refuses a destination that escapes through a symlink", async () => {
    await packageStandard();
    await mkdir(join(root, "dest"), { recursive: true });
    await mkdir(join(root, "outside"), { recursive: true });
    await writeFile(join(root, "outside", "x.txt"), "x");
    await symlink(join(root, "outside"), join(root, "dest", "gen"));
    const result = await materializeArtifact({
      artifactRoot: join(root, "out"),
      destination: join(root, "dest"),
    });
    expect(result.ok).toBe(false);
    await expect(
      readFile(join(root, "outside", "a.txt")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });
});
