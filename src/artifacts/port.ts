/**
 * Artifact ports.
 *
 * A port writes a verified artifact into a destination and writes the
 * receipt's revision chain there as the port record. The destination
 * revision is checked against `expectedRevision` first and exactly: a
 * mismatch writes nothing. A project-owned file is never written over;
 * bytes that differ from the record are refused rather than adopted, and
 * every write is confined to the destination through symlinks.
 */
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { assertConfinedPath, isInside } from "../confinement.js";
import type {
  Diagnostic,
  GenerationReceipt,
  Sha256Integrity,
  TargetRevision,
} from "../contracts/index.js";
import { canonicalBytes, sha256 } from "../integrity/index.js";
import {
  revisionDiagnostics,
  verifyReceiptRevision,
} from "../receipts/index.js";
import { inventory } from "./paths.js";
import { loadArtifact } from "./verify.js";

/** What a caller asks for when porting an artifact. */
export interface MaterializeArtifactInput {
  artifactRoot: string;
  destination: string;
  expectedRevision?: TargetRevision;
  signal?: AbortSignal;
}

/** The outcome of a port: the port record, or why it was refused. */
export type MaterializeResult =
  | {
      ok: true;
      revision: Sha256Integrity;
      receipt: GenerationReceipt;
      written: string[];
    }
  | { ok: false; diagnostics: Diagnostic[] };

function aborted(signal?: AbortSignal): void {
  if (signal?.aborted)
    throw new DOMException("Artifact operation aborted", "AbortError");
}

function diagnostic(code: string, message: string, path?: string): Diagnostic {
  return { code, severity: "error", message, ...(path ? { path } : {}) };
}

/**
 * The revision a destination is observed at.
 *
 * A destination with a verifiable port record is at that record's
 * revision. An absent or empty destination is `absent`; one whose files
 * nobody recorded is `unmanaged`.
 */
async function observedRevision(destination: string): Promise<TargetRevision> {
  let files: string[];
  try {
    files = await inventory(destination);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "absent";
    return "unmanaged";
  }
  try {
    const receipt = JSON.parse(
      await readFile(join(destination, "metadata", "generation.json"), "utf8"),
    ) as GenerationReceipt;
    if (verifyReceiptRevision(receipt)) return receipt.revision;
  } catch {
    // No verifiable record: the tree's own state decides.
  }
  return files.length === 0 ? "absent" : "unmanaged";
}

/**
 * The real location a confined write lands on.
 *
 * The target may not exist yet, so every existing ancestor is resolved
 * through symlinks and must stay inside the destination's real root: a
 * symlinked directory is a way out of the destination even when the path
 * looks contained.
 */
async function confinedWritePath(
  destination: string,
  path: string,
): Promise<string> {
  assertConfinedPath(destination, path);
  const absoluteRoot = resolve(destination);
  let existingRoot = absoluteRoot;
  while (true) {
    try {
      await lstat(existingRoot);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const parent = dirname(existingRoot);
      if (parent === existingRoot) throw error;
      existingRoot = parent;
    }
  }
  const actualExistingRoot = await realpath(existingRoot);
  if (!isInside(actualExistingRoot, actualExistingRoot)) throw new Error(`Path escapes root: ${path}`);
  const actualRoot = join(actualExistingRoot, relative(existingRoot, absoluteRoot));
  const segments = path.split("/");
  for (let depth = segments.length; depth > 0; depth -= 1) {
    const ancestor = join(actualRoot, ...segments.slice(0, depth));
    try {
      await lstat(ancestor);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw new Error(`Path escapes root: ${path}`);
    }
    const actual = await realpath(ancestor);
    if (!isInside(actualExistingRoot, actual))
      throw new Error(`Path escapes root: ${path}`);
    break;
  }
  return join(actualRoot, ...segments);
}

/** Port a verified artifact into a destination. */
export async function materializeArtifact(
  input: MaterializeArtifactInput,
): Promise<MaterializeResult> {
  aborted(input.signal);
  const { loaded, report } = await loadArtifact(input.artifactRoot);
  if (!loaded) return { ok: false, diagnostics: report.diagnostics };

  const destination = resolve(input.destination);
  if (input.expectedRevision !== undefined) {
    const stale = revisionDiagnostics(
      await observedRevision(destination),
      input.expectedRevision,
    );
    if (stale.length)
      return {
        ok: false,
        diagnostics: stale.map(({ code, message }) =>
          diagnostic(code, message),
        ),
      };
  }

  const diagnostics: Diagnostic[] = [];
  const plans = [...loaded.manifest.files].sort((a, b) =>
    a.path.localeCompare(b.path),
  );
  const writes: Array<{ path: string; bytes: Uint8Array }> = [];
  for (const file of plans) {
    const bytes = loaded.files.get(file.path);
    if (!bytes) {
      diagnostics.push(
        diagnostic(
          "artifact-file-invalid",
          "Artifact file is missing or not regular",
          file.path,
        ),
      );
      continue;
    }
    let target: string;
    try {
      target = await confinedWritePath(destination, file.path);
    } catch {
      diagnostics.push(
        diagnostic(
          "target-path-escape",
          "Artifact file path escapes the destination",
          file.path,
        ),
      );
      continue;
    }
    if (file.ownership === "project") {
      let current: Uint8Array | undefined;
      try {
        current = await readFile(target);
      } catch {
        current = undefined;
      }
      if (current && sha256(current) !== file.integrity) {
        diagnostics.push(
          diagnostic(
            "project-overwrite-refused",
            "Project-owned destination bytes differ from the record; overwrite refused",
            file.path,
          ),
        );
        continue;
      }
      if (current) continue;
    }
    writes.push({ path: file.path, bytes });
  }
  if (diagnostics.length) return { ok: false, diagnostics };

  await mkdir(destination, { recursive: true });
  const written: string[] = [];
  for (const { path, bytes } of writes) {
    aborted(input.signal);
    const target = await confinedWritePath(destination, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
    written.push(path);
  }

  // The port record is written last: the revision chain becomes the
  // destination's recorded state only once every file is in place.
  const metadata: Array<[string, Uint8Array]> = [
    ["metadata/project.plan.json", canonicalBytes(loaded.plan)],
    ["metadata/project.lock.json", canonicalBytes(loaded.lock)],
    ["metadata/generation.json", canonicalBytes(loaded.receipt)],
  ];
  for (const [path, bytes] of metadata) {
    aborted(input.signal);
    const target = await confinedWritePath(destination, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
    written.push(path);
  }

  return {
    ok: true,
    revision: loaded.receipt.revision,
    receipt: loaded.receipt,
    written: written.sort(),
  };
}
