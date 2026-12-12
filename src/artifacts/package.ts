/**
 * Workspace packaging.
 *
 * The plan's declared targets are read confined to the workspace root,
 * and the receipt records what was planned against what was observed, so
 * a project-owned file that drifted is visible in the record and is
 * never silently rewritten. The tree is staged and published
 * atomically: `manifest.json` is written last, so an artifact without
 * its signature is never a finished one.
 */
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import type {
  GenerationArtifactReceipt,
  GenerationReceipt,
  PortableArtifactFile,
  PortableArtifactManifest,
  ProjectLock,
  ProjectPlan,
  Sha256Integrity,
  TargetRevision,
} from "../contracts/index.js";
import {
  canonicalBytes,
  documentIntegrity,
  sha256,
} from "../integrity/index.js";
import type { AtomicPromotionOps } from "../promotion.js";
import { nodeAtomicPromotionOps } from "../promotion.js";
import {
  createGenerationReceipt,
  verifyReceiptRevision,
} from "../receipts/index.js";
import { confinedFile, inventory, portable } from "./paths.js";
import { loadArtifact } from "./verify.js";

/** What a caller declares when packaging a workspace. */
export interface PackageWorkspaceInput {
  root: string;
  outputDirectory: string;
  plan: ProjectPlan;
  lock: ProjectLock;
  kitVersion: string;
  /** The declared file list. Defaults to the plan's targets. */
  files?: readonly string[];
  signal?: AbortSignal;
  promotionOps?: AtomicPromotionOps;
}

function aborted(signal?: AbortSignal): void {
  if (signal?.aborted)
    throw new DOMException("Artifact operation aborted", "AbortError");
}

async function ensureFreshOutput(output: string): Promise<string> {
  const absolute = resolve(output);
  const parent = dirname(absolute);
  const parentStat = await lstat(parent);
  if (
    !parentStat.isDirectory() ||
    parentStat.isSymbolicLink() ||
    (await realpath(parent)) !== parent
  )
    throw new Error("Artifact output parent must be an existing real directory");
  try {
    await lstat(absolute);
    throw new Error("Artifact output already exists; collision refused");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return absolute;
}

async function writeStaging(
  staging: string,
  manifest: PortableArtifactManifest,
  metadata: Map<string, Uint8Array>,
  files: Map<string, Uint8Array>,
): Promise<void> {
  for (const [path, bytes] of [
    ...metadata,
    ...[...files].map(
      ([path, bytes]) => [`files/${path}`, bytes] as const,
    ),
  ]) {
    const destination = join(staging, ...path.split("/"));
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, bytes, { flag: "wx" });
  }
  await writeFile(join(staging, "manifest.json"), canonicalBytes(manifest), {
    flag: "wx",
  });
}

async function publishStaging(
  staging: string,
  output: string,
  ops: AtomicPromotionOps,
  signal?: AbortSignal,
): Promise<void> {
  await mkdir(output, { mode: 0o755 });
  const owned = await stat(output);
  try {
    const paths = (await inventory(staging))
      .filter((path) => path !== "manifest.json")
      .sort();
    paths.push("manifest.json");
    for (const path of paths) {
      aborted(signal);
      const destination = join(output, ...path.split("/"));
      await mkdir(dirname(destination), { recursive: true });
      const result = await ops.promoteFileNoReplace(
        join(staging, ...path.split("/")),
        destination,
      );
      if (result.kind === "destination-exists")
        throw new Error("Artifact promotion collision refused");
    }
  } catch (error) {
    try {
      const current = await stat(output);
      if (current.dev === owned.dev && current.ino === owned.ino)
        await rm(output, { recursive: true });
    } catch {
      // Preserve an uncertain destination rather than deleting another
      // process's data.
    }
    throw error;
  }
}

/**
 * The revision the workspace is recorded at.
 *
 * The receipt a packaging run produces chains to the build it replaces:
 * the workspace's own record when that record verifies, so the receipt's
 * revision chain becomes the port record.
 */
async function workspaceRevision(root: string): Promise<TargetRevision> {
  try {
    const receipt = JSON.parse(
      await readFile(join(root, "metadata", "generation.json"), "utf8"),
    ) as GenerationReceipt;
    return verifyReceiptRevision(receipt) ? receipt.revision : "unmanaged";
  } catch {
    return "unmanaged";
  }
}

/** Package a workspace into a portable artifact. */
export async function packageWorkspace(
  input: PackageWorkspaceInput,
): Promise<PortableArtifactManifest> {
  aborted(input.signal);
  const root = resolve(input.root);
  const targets = [...input.plan.artifacts].sort((a, b) =>
    a.target.localeCompare(b.target),
  );
  if (input.files) {
    const declared = [...input.files].sort();
    const planned = targets.map(({ target }) => target);
    if (declared.join("\0") !== planned.join("\0"))
      throw new Error("Declared file list does not match the plan inventory");
  }

  const bytes = new Map<string, Uint8Array>();
  const manifestFiles: PortableArtifactFile[] = [];
  const receiptArtifacts: GenerationArtifactReceipt[] = [];
  for (const planned of targets) {
    aborted(input.signal);
    if (!portable(planned.target))
      throw new Error(`Planned target is not portable: ${planned.target}`);
    const observed = await confinedFile(root, planned.target);
    const observedIntegrity = sha256(observed);
    if (
      planned.ownership === "managed" &&
      observedIntegrity !== planned.integrity
    )
      throw new Error(`Managed workspace artifact drift: ${planned.target}`);
    bytes.set(planned.target, observed);
    manifestFiles.push({
      path: planned.target,
      integrity: observedIntegrity,
      ownership: planned.ownership,
    });
    receiptArtifacts.push({
      target: planned.target,
      plannedIntegrity: planned.integrity,
      observedIntegrity,
      ownership: planned.ownership,
      contributors: planned.contributors,
    });
  }

  const receipt = createGenerationReceipt({
    kitVersion: input.kitVersion,
    plan: input.plan,
    lock: input.lock,
    previousRevision: await workspaceRevision(root),
    artifacts: receiptArtifacts,
  });
  const planBytes = canonicalBytes(input.plan);
  const lockBytes = canonicalBytes(input.lock);
  const receiptBytes = canonicalBytes(receipt);
  const metadata = new Map<string, Uint8Array>([
    ["metadata/project.plan.json", planBytes],
    ["metadata/project.lock.json", lockBytes],
    ["metadata/generation.json", receiptBytes],
  ]);
  const unsigned: Omit<PortableArtifactManifest, "artifactIntegrity"> = {
    schemaVersion: 1,
    kitVersion: receipt.kitVersion,
    projectRevision: receipt.revision,
    planIntegrity: receipt.planIntegrity,
    lockIntegrity: receipt.lockIntegrity,
    metadata: {
      plan: {
        path: "metadata/project.plan.json",
        integrity: sha256(planBytes),
      },
      lock: {
        path: "metadata/project.lock.json",
        integrity: sha256(lockBytes),
      },
      receipt: {
        path: "metadata/generation.json",
        integrity: sha256(receiptBytes),
      },
    },
    files: manifestFiles,
  };
  const manifest: PortableArtifactManifest = {
    ...unsigned,
    artifactIntegrity: documentIntegrity(unsigned),
  };

  const output = await ensureFreshOutput(input.outputDirectory);
  const staging = await mkdtemp(
    join(dirname(output), `.${basename(output)}.arrow-artifact-stage-`),
  );
  try {
    await writeStaging(staging, manifest, metadata, bytes);
    const verified = (await loadArtifact(staging)).report;
    if (!verified.ok)
      throw new Error("Staged artifact failed self-verification");
    aborted(input.signal);
    await publishStaging(
      staging,
      output,
      input.promotionOps ?? nodeAtomicPromotionOps,
      input.signal,
    );
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  return manifest;
}
