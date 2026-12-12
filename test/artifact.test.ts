import { mkdtemp, rm, symlink, writeFile, mkdir, lstat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Ownership, Sha256Integrity } from "../src/contracts/index.js";
import { sha256 } from "../src/integrity/index.js";
import {
  materializeInto,
  verifyPortableArtifact,
} from "../src/artifacts/index.js";
import {
  buildArtifact,
  sealManifest,
  stripManifest,
  writeArtifact,
  type ArtifactFixture,
} from "./helpers/artifact.js";
import { codes } from "./helpers/report.js";

const encoder = new TextEncoder();

let root: string;
let artifact: string;
let target: string;

function standard(): ArtifactFixture {
  return buildArtifact([
    { target: "gen/a.txt", content: "alpha", ownership: "managed" },
    { target: "own/b.txt", content: "beta", ownership: "project" },
  ]);
}

async function writeFixture(fixture: ArtifactFixture): Promise<void> {
  await writeArtifact(artifact, fixture);
}

async function materialize(options: {
  ownership?: Record<string, Ownership>;
  expected?: Record<string, Sha256Integrity>;
} = {}) {
  return materializeInto({
    artifactRoot: artifact,
    targetRoot: target,
    ownership: options.ownership ?? { "gen/a.txt": "managed", "own/b.txt": "project" },
    expected: options.expected ?? {},
  });
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "arrow-tooling-artifact-"));
  artifact = join(root, "artifact");
  target = join(root, "target");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("portable artifact verification", () => {
  it("verifies a well-formed artifact", async () => {
    await writeFixture(standard());
    const report = await verifyPortableArtifact(artifact);
    expect(report.ok).toBe(true);
  });

  it("refuses a missing manifest", async () => {
    await mkdir(artifact, { recursive: true });
    const report = await verifyPortableArtifact(artifact);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("invalid-artifact-manifest");
  });

  it("refuses a tampered manifest signature", async () => {
    const fixture = standard();
    await writeFixture({
      ...fixture,
      manifest: {
        ...fixture.manifest,
        artifactIntegrity: "sha256:" + "0".repeat(64),
      },
    });
    const report = await verifyPortableArtifact(artifact);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("artifact-integrity-mismatch");
  });

  it("refuses a tampered file", async () => {
    const fixture = standard();
    await writeFixture(fixture);
    await writeFile(join(artifact, "files", "gen", "a.txt"), "tampered");
    const report = await verifyPortableArtifact(artifact);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("artifact-file-integrity-mismatch");
  });

  it("refuses an undeclared file", async () => {
    const fixture = standard();
    await writeFixture(fixture);
    await mkdir(join(artifact, "files", "gen"), { recursive: true });
    await writeFile(join(artifact, "files", "gen", "extra.txt"), "extra");
    const report = await verifyPortableArtifact(artifact);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("unexpected-artifact-file");
  });

  it("refuses a missing declared file", async () => {
    const fixture = standard();
    await writeFixture(fixture);
    await rm(join(artifact, "files", "own", "b.txt"));
    const report = await verifyPortableArtifact(artifact);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("missing-artifact-file");
  });

  it("refuses non-canonical manifest bytes", async () => {
    const fixture = standard();
    await writeFixture(fixture);
    const text = new TextDecoder().decode(
      (
        await import("node:fs/promises").then((fs) =>
          fs.readFile(join(artifact, "manifest.json")),
        )
      ) as Uint8Array,
    );
    await writeFile(
      join(artifact, "manifest.json"),
      JSON.stringify(JSON.parse(text), null, 2),
    );
    const report = await verifyPortableArtifact(artifact);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("artifact-manifest-not-canonical");
  });

  it("refuses a manifest whose file inventory is unsorted or duplicated", async () => {
    const fixture = standard();
    const files = [...fixture.manifest.files].reverse();
    await writeFixture({
      ...fixture,
      manifest: sealManifest({ ...stripManifest(fixture.manifest), files }),
    });
    const report = await verifyPortableArtifact(artifact);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("artifact-file-order-invalid");
  });

  it("refuses a symlinked artifact entry", async () => {
    const fixture = standard();
    await writeFixture(fixture);
    await symlink(
      join(artifact, "files", "gen", "a.txt"),
      join(artifact, "files", "gen", "link.txt"),
    );
    const report = await verifyPortableArtifact(artifact);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("unsafe-artifact-entry");
  });

  it("refuses a planned artifact missing from the package", async () => {
    const fixture = buildArtifact([
      { target: "gen/a.txt", content: "alpha", ownership: "managed" },
    ]);
    await writeFixture(fixture);
    const withPlan = buildArtifact([
      { target: "gen/a.txt", content: "alpha", ownership: "managed" },
      { target: "gen/c.txt", content: "gamma", ownership: "managed" },
    ]);
    await writeFile(
      join(artifact, "metadata", "project.plan.json"),
      withPlan.metadata.get("metadata/project.plan.json"),
    );
    await writeFile(
      join(artifact, "metadata", "generation.json"),
      withPlan.metadata.get("metadata/generation.json"),
    );
    const report = await verifyPortableArtifact(artifact);
    expect(report.ok).toBe(false);
    expect(codes(report)).toContain("artifact-plan-inventory-mismatch");
  });
});

describe("confined materialization", () => {
  it("writes files into an absent destination", async () => {
    await writeFixture(standard());
    const result = await materialize();
    expect(result.kind).toBe("written");
    const { readFile } = await import("node:fs/promises");
    expect(
      new TextDecoder().decode(
        (await readFile(join(target, "gen", "a.txt"))) as Uint8Array,
      ),
    ).toBe("alpha");
  });

  it("refuses a fresh but non-empty destination", async () => {
    await writeFixture(standard());
    await mkdir(join(target, "gen"), { recursive: true });
    await writeFile(join(target, "gen", "a.txt"), "mine");
    const result = await materialize();
    expect(result.kind).toBe("rejected");
    if (result.kind !== "rejected") return;
    expect(codes({ ok: false, diagnostics: result.diagnostics })).toContain(
      "target-not-fresh",
    );
  });

  it("refuses managed drift against the expected revision", async () => {
    await writeFixture(standard());
    const result = await materialize({
      expected: {
        "gen/a.txt": sha256("something-else"),
      },
    });
    expect(result.kind).toBe("rejected");
    if (result.kind !== "rejected") return;
    expect(codes({ ok: false, diagnostics: result.diagnostics })).toContain(
      "managed-drift",
    );
  });

  it("refuses to overwrite project-owned bytes", async () => {
    await writeFixture(standard());
    const result = await materialize({
      ownership: { "gen/a.txt": "managed", "own/b.txt": "project" },
      expected: { "own/b.txt": sha256("a-different-project-revision") },
    });
    expect(result.kind).toBe("rejected");
    if (result.kind !== "rejected") return;
    expect(codes({ ok: false, diagnostics: result.diagnostics })).toContain(
      "project-overwrite-refused",
    );
  });

  it("preserves project-owned bytes and writes managed bytes", async () => {
    await writeFixture(standard());
    await mkdir(join(target, "own"), { recursive: true });
    await writeFile(join(target, "own", "b.txt"), "project-bytes");
    const result = await materialize({
      ownership: { "gen/a.txt": "managed", "own/b.txt": "project" },
      expected: { "own/b.txt": sha256("project-bytes") },
    });
    expect(result.kind).toBe("written");
    const { readFile } = await import("node:fs/promises");
    expect(
      new TextDecoder().decode(
        (await readFile(join(target, "own", "b.txt"))) as Uint8Array,
      ),
    ).toBe("project-bytes");
  });

  it("refuses a target path escape in the artifact", async () => {
    const fixture = buildArtifact([
      { target: "gen/a.txt", content: "alpha", ownership: "managed" },
    ]);
    const escaped = sealManifest({
      ...stripManifest(fixture.manifest),
      files: [
        { path: "../escape.txt", integrity: sha256("x"), ownership: "managed" },
      ],
    });
    await writeArtifact(artifact, {
      ...fixture,
      manifest: escaped,
    });
    const result = await materialize({
      ownership: { "../escape.txt": "managed" },
    });
    expect(result.kind).toBe("rejected");
  });

  it("refuses a symlink in the target root", async () => {
    await writeFixture(standard());
    await mkdir(join(root, "outside"), { recursive: true });
    await symlink(join(root, "outside"), target);
    const result = await materialize();
    expect(result.kind).toBe("rejected");
    if (result.kind !== "rejected") return;
    expect(codes({ ok: false, diagnostics: result.diagnostics })).toContain(
      "target-not-fresh",
    );
  });
});
