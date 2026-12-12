/**
 * Artifact materialization from locked sources.
 *
 * Contributors name source files relative to a locked resource's root.
 * Every file is read confined to that root and checked against the
 * integrity the contributor recorded, so a changed source is refused
 * before anything is assembled.
 */
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, win32 } from "node:path";
import type {
  Diagnostic,
  PlanArtifact,
  ProjectPlan,
  Sha256Integrity,
} from "../contracts/index.js";
import { sha256 } from "../integrity/index.js";

/** One assembled artifact, before it is written anywhere. */
export interface MaterializedArtifact {
  target: string;
  bytes: Uint8Array;
  materializedIntegrity: Sha256Integrity;
}

/** The outcome of assembling a plan's artifacts. */
export type MaterializationResult =
  | { ok: true; artifacts: MaterializedArtifact[] }
  | { ok: false; diagnostics: Diagnostic[] };

/** Where each locked resource's source root sits on this machine. */
export interface MaterializationRuntime {
  sourceRoots: ReadonlyMap<string, string>;
}

function diagnostic(code: string, message: string, path?: string): Diagnostic {
  return { code, severity: "error", message, ...(path ? { path } : {}) };
}

function portablePath(path: string): boolean {
  return (
    path.length > 0 &&
    !path.startsWith("/") &&
    !/^[A-Za-z]:[\\/]/.test(path) &&
    !path.includes("\\") &&
    path
      .split("/")
      .every((segment) => segment && segment !== "." && segment !== "..")
  );
}

function contained(root: string, child: string): boolean {
  const value = relative(root, child);
  return (
    value !== ".." &&
    !value.startsWith(`..${"/"}`) &&
    !isAbsolute(value) &&
    !win32.isAbsolute(value)
  );
}

async function readContributor(
  root: string,
  sourcePath: string,
): Promise<Uint8Array> {
  if (!portablePath(sourcePath))
    throw Object.assign(new Error("Source path escapes root"), {
      code: "source-path-escape",
    });
  const lexicalRoot = resolve(root);
  const lexical = resolve(lexicalRoot, ...sourcePath.split("/"));
  if (!contained(lexicalRoot, lexical))
    throw Object.assign(new Error("Source path escapes root"), {
      code: "source-path-escape",
    });
  const info = await lstat(lexical);
  if (!info.isFile() || info.isSymbolicLink())
    throw Object.assign(new Error("Source is not a regular file"), {
      code: "source-not-regular",
    });
  const actualRoot = await realpath(lexicalRoot);
  const actual = await realpath(lexical);
  if (!contained(actualRoot, actual))
    throw Object.assign(new Error("Source path escapes root"), {
      code: "source-path-escape",
    });
  return readFile(actual);
}

async function materializeArtifact(
  artifact: PlanArtifact,
  runtime: MaterializationRuntime,
  diagnostics: Diagnostic[],
): Promise<MaterializedArtifact | undefined> {
  if (artifact.contributors.length === 0) {
    diagnostics.push(
      diagnostic(
        "artifact-has-no-contributors",
        "Artifact has no source contributors",
        artifact.target,
      ),
    );
    return undefined;
  }
  const chunks: Uint8Array[] = [];
  for (const contributor of artifact.contributors) {
    const root = runtime.sourceRoots.get(contributor.resource.provenanceId);
    if (!root) {
      diagnostics.push(
        diagnostic(
          "missing-source-root",
          "Contributor resource has no source root",
          contributor.sourcePath,
        ),
      );
      continue;
    }
    try {
      const bytes = await readContributor(root, contributor.sourcePath);
      if (sha256(bytes) !== contributor.integrity) {
        diagnostics.push(
          diagnostic(
            "source-integrity-mismatch",
            "Source bytes do not match the contributor integrity",
            contributor.sourcePath,
          ),
        );
        continue;
      }
      chunks.push(bytes);
    } catch (error) {
      const thrownCode =
        error && typeof error === "object" && "code" in error
          ? (error.code as string | undefined)
          : undefined;
      const code =
        thrownCode === "source-path-escape"
          ? "source-path-escape"
          : thrownCode === "ENOENT"
            ? "source-missing"
            : "source-not-regular";
      diagnostics.push(
        diagnostic(
          code,
          error instanceof Error ? error.message : String(error),
          contributor.sourcePath,
        ),
      );
    }
  }
  if (chunks.length !== artifact.contributors.length) return undefined;
  const size = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const materializedIntegrity = sha256(bytes);
  if (materializedIntegrity !== artifact.integrity) {
    diagnostics.push(
      diagnostic(
        "artifact-integrity-mismatch",
        "Assembled artifact bytes do not match the plan integrity",
        artifact.target,
      ),
    );
    return undefined;
  }
  return { target: artifact.target, bytes, materializedIntegrity };
}

/**
 * Assemble every artifact of a plan from its locked sources.
 *
 * The result carries the exact bytes and their digest, ready to be
 * written to a destination by the materialization step.
 */
export async function materializeArtifacts(
  plan: ProjectPlan,
  runtime: MaterializationRuntime,
): Promise<MaterializationResult> {
  const diagnostics: Diagnostic[] = [];
  const artifacts: MaterializedArtifact[] = [];
  for (const artifact of plan.artifacts) {
    const materialized = await materializeArtifact(artifact, runtime, diagnostics);
    if (materialized) artifacts.push(materialized);
  }
  return diagnostics.length > 0
    ? { ok: false, diagnostics }
    : { ok: true, artifacts };
}
