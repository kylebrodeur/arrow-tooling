/**
 * Test-only builders for portable artifact fixtures.
 *
 * A fixture is the exact tree a packaged artifact carries: a manifest,
 * three canonical metadata documents, and the declared files.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  GenerationArtifactReceipt,
  GenerationReceipt,
  Ownership,
  PortableArtifactManifest,
  ProjectLock,
  ProjectPlan,
  Sha256Integrity,
  TargetRevision,
} from "../../src/contracts/index.js";
import { canonicalBytes, sha256 } from "../../src/integrity/index.js";
import { createGenerationReceipt } from "../../src/receipts/index.js";

export const KIT_VERSION = "9.9.9";

export interface ArtifactFileInput {
  target: string;
  content: string;
  ownership: Ownership;
  /** A planned integrity that differs from the bytes, for drift fixtures. */
  plannedIntegrity?: Sha256Integrity;
}

export interface ArtifactFixture {
  plan: ProjectPlan;
  lock: ProjectLock;
  receipt: GenerationReceipt;
  manifest: PortableArtifactManifest;
  metadata: Map<string, Uint8Array>;
  bytes: Map<string, Uint8Array>;
}

export function sealManifest(
  manifest: Omit<PortableArtifactManifest, "artifactIntegrity">,
): PortableArtifactManifest {
  return {
    ...manifest,
    artifactIntegrity: sha256(canonicalBytes(manifest)),
  };
}

export function stripManifest(
  manifest: PortableArtifactManifest,
): Omit<PortableArtifactManifest, "artifactIntegrity"> {
  const { artifactIntegrity: _ignored, ...unsigned } = manifest;
  return unsigned;
}

/** A plan and a lock for a declared target list. */
export function planFor(files: ArtifactFileInput[]): {
  plan: ProjectPlan;
  lock: ProjectLock;
} {
  const plan: ProjectPlan = {
    schemaVersion: 1,
    artifacts: [...files]
      .sort((a, b) => a.target.localeCompare(b.target))
      .map((file) => ({
        target: file.target,
        integrity: file.plannedIntegrity ?? sha256(file.content),
        ownership: file.ownership,
        contributors: [],
      })),
  };
  return { plan, lock: { schemaVersion: 1, resources: [] } };
}

export function buildArtifact(
  files: ArtifactFileInput[],
  options: { previousRevision?: TargetRevision; kitVersion?: string } = {},
): ArtifactFixture {
  const encoder = new TextEncoder();
  const bytes = new Map<string, Uint8Array>();
  const receiptArtifacts: GenerationArtifactReceipt[] = [];
  const manifestFiles: PortableArtifactManifest["files"] = [];
  for (const file of [...files].sort((a, b) => a.target.localeCompare(b.target))) {
    const encoded = encoder.encode(file.content);
    const observed = sha256(encoded);
    bytes.set(file.target, encoded);
    receiptArtifacts.push({
      target: file.target,
      plannedIntegrity: file.plannedIntegrity ?? observed,
      observedIntegrity: observed,
      ownership: file.ownership,
      contributors: [],
    });
    manifestFiles.push({
      path: file.target,
      integrity: observed,
      ownership: file.ownership,
    });
  }
  const { plan, lock } = planFor(files);
  const receipt = createGenerationReceipt({
    kitVersion: options.kitVersion ?? KIT_VERSION,
    plan,
    lock,
    previousRevision: options.previousRevision ?? "absent",
    artifacts: receiptArtifacts,
  });
  const metadataBytes = {
    plan: canonicalBytes(plan),
    lock: canonicalBytes(lock),
    receipt: canonicalBytes(receipt),
  };
  const metadata = new Map<string, Uint8Array>([
    ["metadata/project.plan.json", metadataBytes.plan],
    ["metadata/project.lock.json", metadataBytes.lock],
    ["metadata/generation.json", metadataBytes.receipt],
  ]);
  const manifest = sealManifest({
    schemaVersion: 1,
    kitVersion: receipt.kitVersion,
    projectRevision: receipt.revision,
    planIntegrity: receipt.planIntegrity,
    lockIntegrity: receipt.lockIntegrity,
    metadata: {
      plan: {
        path: "metadata/project.plan.json",
        integrity: sha256(metadataBytes.plan),
      },
      lock: {
        path: "metadata/project.lock.json",
        integrity: sha256(metadataBytes.lock),
      },
      receipt: {
        path: "metadata/generation.json",
        integrity: sha256(metadataBytes.receipt),
      },
    },
    files: manifestFiles,
  });
  return { plan, lock, receipt, manifest, metadata, bytes };
}

async function writeTargetFile(
  path: string,
  content: Uint8Array | string,
  flag: "wx" | "w",
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, { flag });
}

export async function writeArtifact(
  root: string,
  fixture: ArtifactFixture,
): Promise<void> {
  for (const [path, content] of fixture.metadata)
    await writeTargetFile(join(root, path), content, "wx");
  for (const [target, content] of fixture.bytes)
    await writeTargetFile(join(root, "files", ...target.split("/")), content, "wx");
  await writeTargetFile(
    join(root, "manifest.json"),
    canonicalBytes(fixture.manifest),
    "wx",
  );
}
