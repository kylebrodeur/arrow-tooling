/**
 * Confined materialization of a portable artifact into a destination.
 *
 * The destination must be fresh or exactly what the caller recorded:
 *
 * - A file nobody recorded is a destination that is not fresh, and it is
 *   refused rather than adopted.
 * - A recorded file that differs from reality is drift. For a managed
 *   file that is `managed-drift`; for a project-owned file it is
 *   `project-overwrite-refused`, because writing would overwrite bytes
 *   the project owns.
 * - A project-owned file is never written over. Whatever is there stays.
 */
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type {
  Diagnostic,
  Ownership,
  Sha256Integrity,
} from "../contracts/index.js";
import { sha256 } from "../integrity/index.js";
import { inventory, portable } from "./paths.js";
import { loadArtifact, verifyPortableArtifact } from "./verify.js";

/** What a caller knows about a destination before materializing. */
export interface MaterializeIntoInput {
  artifactRoot: string;
  targetRoot: string;
  /** Who owns each target path. */
  ownership: Record<string, Ownership>;
  /** The digest each destination file is recorded at, if it exists. */
  expected: Record<string, Sha256Integrity>;
}

/** The outcome of materializing into a destination. */
export type MaterializeIntoResult =
  | { kind: "written"; files: string[] }
  | { kind: "rejected"; diagnostics: Diagnostic[] };

function diagnostic(code: string, message: string, path?: string): Diagnostic {
  return { code, severity: "error", message, ...(path ? { path } : {}) };
}

async function destinationInventory(
  targetRoot: string,
): Promise<Map<string, Sha256Integrity> | undefined> {
  let info;
  try {
    info = await lstat(targetRoot);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return new Map();
    return undefined;
  }
  if (!info.isDirectory() || info.isSymbolicLink()) return undefined;
  try {
    const files = new Map<string, Sha256Integrity>();
    for (const path of await inventory(targetRoot))
      files.set(path, sha256(await readFile(join(targetRoot, ...path.split("/")))));
    return files;
  } catch {
    return undefined;
  }
}

/** Materialize a verified artifact into a confined destination. */
export async function materializeInto(
  input: MaterializeIntoInput,
): Promise<MaterializeIntoResult> {
  const verified = await verifyPortableArtifact(input.artifactRoot);
  if (!verified.ok)
    return { kind: "rejected", diagnostics: verified.diagnostics };
  const loaded = await loadArtifact(input.artifactRoot);
  if (!loaded.loaded)
    return { kind: "rejected", diagnostics: loaded.report.diagnostics };

  const diagnostics: Diagnostic[] = [];
  for (const file of loaded.loaded.manifest.files)
    if (!portable(file.path))
      diagnostics.push(
        diagnostic(
          "target-path-escape",
          "Artifact file path is not portable",
          file.path,
        ),
      );
  if (diagnostics.length) return { kind: "rejected", diagnostics };

  const actual = await destinationInventory(input.targetRoot);
  if (!actual)
    return {
      kind: "rejected",
      diagnostics: [
        diagnostic(
          "target-not-fresh",
          "Materialization destination is not a fresh real directory",
        ),
      ],
    };

  const paths = new Set([...actual.keys(), ...Object.keys(input.expected)]);
  for (const path of [...paths].sort()) {
    const observed = actual.get(path);
    const expected = input.expected[path];
    if (observed !== undefined && expected === undefined) {
      diagnostics.push(
        diagnostic(
          "target-not-fresh",
          "Destination contains a file nobody recorded",
          path,
        ),
      );
      continue;
    }
    if (expected !== undefined && observed !== expected) {
      const ownership = input.ownership[path] ?? "managed";
      diagnostics.push(
        diagnostic(
          ownership === "project"
            ? "project-overwrite-refused"
            : "managed-drift",
          ownership === "project"
            ? "Project-owned destination bytes differ from the record; overwrite refused"
            : "Managed destination drifted from the record",
          path,
        ),
      );
    }
  }
  if (diagnostics.length) return { kind: "rejected", diagnostics };

  const targetRoot = resolve(input.targetRoot);
  await mkdir(targetRoot, { recursive: true });
  const written: string[] = [];
  for (const file of [...loaded.loaded.manifest.files].sort((a, b) =>
    a.path.localeCompare(b.path),
  )) {
    const ownership = input.ownership[file.path] ?? file.ownership;
    const destination = join(targetRoot, ...file.path.split("/"));
    if (ownership === "project" && actual.has(file.path)) continue;
    await mkdir(dirname(destination), { recursive: true });
    const bytes = loaded.loaded.files.get(file.path);
    if (!bytes)
      return {
        kind: "rejected",
        diagnostics: [
          diagnostic(
            "artifact-file-invalid",
            "Artifact file is missing or not regular",
            file.path,
          ),
        ],
      };
    await writeFile(destination, bytes, {
      flag: ownership === "project" ? "wx" : "w",
    });
    written.push(file.path);
  }
  return { kind: "written", files: written };
}
