/**
 * Portable artifact verification.
 *
 * A portable artifact is only trusted after its whole integrity chain
 * checks out: the manifest signs the file inventory, the metadata
 * documents chain to the plan and the lock, the receipt's revision still
 * matches its own fields, and every carried file is exactly the bytes its
 * digest says. Everything is checked before anything is reported, so one
 * pass tells the whole story.
 */
import { lstat, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import type {
  Diagnostic,
  GenerationReceipt,
  JsonValue,
  PortableArtifactManifest,
  ProjectLock,
  ProjectPlan,
  Sha256Integrity,
  ValidationReport,
} from "../contracts/index.js";
import {
  canonicalBytes,
  documentIntegrity,
  sha256,
} from "../integrity/index.js";
import { verifyReceiptRevision } from "../receipts/index.js";
import { confinedFile, inventory, portable } from "./paths.js";

/** A verified artifact: its manifest, metadata and carried files. */
export interface LoadedArtifact {
  manifest: PortableArtifactManifest;
  plan: ProjectPlan;
  lock: ProjectLock;
  receipt: GenerationReceipt;
  files: Map<string, Uint8Array>;
}

const REQUIRED_METADATA = {
  plan: "metadata/project.plan.json",
  lock: "metadata/project.lock.json",
  receipt: "metadata/generation.json",
} as const;

function diagnostic(
  code: string,
  message: string,
  path?: string,
): Diagnostic {
  return { code, severity: "error", message, ...(path ? { path } : {}) };
}

function parseJson<T>(bytes: Uint8Array): T {
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

function isManifest(value: unknown): value is PortableArtifactManifest {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return false;
  const manifest = value as Record<string, unknown>;
  return (
    manifest.schemaVersion === 1 &&
    typeof manifest.kitVersion === "string" &&
    typeof manifest.projectRevision === "string" &&
    typeof manifest.planIntegrity === "string" &&
    typeof manifest.lockIntegrity === "string" &&
    typeof manifest.artifactIntegrity === "string" &&
    !!manifest.metadata &&
    typeof manifest.metadata === "object" &&
    Array.isArray(manifest.files) &&
    manifest.files.every(
      (file) =>
        !!file &&
        typeof file === "object" &&
        typeof (file as Record<string, unknown>).path === "string" &&
        typeof (file as Record<string, unknown>).integrity === "string" &&
        ((file as Record<string, unknown>).ownership === "managed" ||
          (file as Record<string, unknown>).ownership === "project"),
    )
  );
}

/** Load and verify an artifact tree. */
export async function loadArtifact(
  root: string,
): Promise<{ loaded?: LoadedArtifact; report: ValidationReport }> {
  const diagnostics: Diagnostic[] = [];
  let actualRoot: string;
  try {
    const info = await lstat(resolve(root));
    if (!info.isDirectory() || info.isSymbolicLink())
      throw new Error("Artifact root is not a real directory");
    actualRoot = await realpath(resolve(root));
  } catch {
    return {
      report: {
        ok: false,
        diagnostics: [
          diagnostic(
            "invalid-artifact-root",
            "Artifact root must be a real directory",
          ),
        ],
      },
    };
  }

  let manifest: PortableArtifactManifest;
  let manifestBytes: Uint8Array;
  try {
    manifestBytes = await confinedFile(actualRoot, "manifest.json");
    const parsed: unknown = parseJson(manifestBytes);
    if (!isManifest(parsed)) throw new Error("Malformed manifest");
    manifest = parsed;
  } catch {
    return {
      report: {
        ok: false,
        diagnostics: [
          diagnostic(
            "invalid-artifact-manifest",
            "Artifact manifest is missing or malformed",
            "manifest.json",
          ),
        ],
      },
    };
  }

  if (
    Buffer.compare(
      Buffer.from(manifestBytes),
      canonicalBytes(manifest as unknown as JsonValue),
    ) !== 0
  )
    diagnostics.push(
      diagnostic(
        "artifact-manifest-not-canonical",
        "Artifact manifest is not canonical JSON",
        "manifest.json",
      ),
    );

  const { artifactIntegrity, ...unsigned } = manifest;
  if (documentIntegrity(unsigned) !== artifactIntegrity)
    diagnostics.push(
      diagnostic(
        "artifact-integrity-mismatch",
        "Artifact manifest integrity is invalid",
        "manifest.json",
      ),
    );

  for (const [name, path] of Object.entries(REQUIRED_METADATA))
    if (manifest.metadata[name as keyof typeof REQUIRED_METADATA].path !== path)
      diagnostics.push(
        diagnostic(
          "artifact-metadata-path-mismatch",
          "Artifact metadata path is not canonical",
          path,
        ),
      );

  const metadataBytes = new Map<string, Uint8Array>();
  for (const entry of Object.values(manifest.metadata)) {
    try {
      const bytes = await confinedFile(actualRoot, entry.path);
      metadataBytes.set(entry.path, bytes);
      if (sha256(bytes) !== entry.integrity)
        diagnostics.push(
          diagnostic(
            "artifact-metadata-integrity-mismatch",
            "Artifact metadata digest is invalid",
            entry.path,
          ),
        );
      const parsed: unknown = parseJson(bytes);
      if (
        Buffer.compare(
          Buffer.from(bytes),
          canonicalBytes(parsed as JsonValue),
        ) !== 0
      )
        diagnostics.push(
          diagnostic(
            "artifact-metadata-not-canonical",
            "Artifact metadata is not canonical JSON",
            entry.path,
          ),
        );
    } catch {
      diagnostics.push(
        diagnostic(
          "artifact-metadata-invalid",
          "Artifact metadata is missing or malformed",
          entry.path,
        ),
      );
    }
  }

  let plan: ProjectPlan | undefined;
  let lock: ProjectLock | undefined;
  let receipt: GenerationReceipt | undefined;
  try {
    plan = parseJson<ProjectPlan>(
      metadataBytes.get(REQUIRED_METADATA.plan) as Uint8Array,
    );
    lock = parseJson<ProjectLock>(
      metadataBytes.get(REQUIRED_METADATA.lock) as Uint8Array,
    );
    receipt = parseJson<GenerationReceipt>(
      metadataBytes.get(REQUIRED_METADATA.receipt) as Uint8Array,
    );
  } catch {
    // The metadata diagnostics above already name the bad document.
  }

  if (plan && lock && receipt) {
    if (!verifyReceiptRevision(receipt))
      diagnostics.push(
        diagnostic(
          "receipt-revision-mismatch",
          "Generation receipt revision is invalid",
          REQUIRED_METADATA.receipt,
        ),
      );
    if (
      documentIntegrity(plan) !== manifest.planIntegrity ||
      receipt.planIntegrity !== manifest.planIntegrity
    )
      diagnostics.push(
        diagnostic(
          "artifact-plan-chain-mismatch",
          "Artifact plan integrity chain is invalid",
          REQUIRED_METADATA.plan,
        ),
      );
    if (
      documentIntegrity(lock) !== manifest.lockIntegrity ||
      receipt.lockIntegrity !== manifest.lockIntegrity
    )
      diagnostics.push(
        diagnostic(
          "artifact-lock-chain-mismatch",
          "Artifact lock integrity chain is invalid",
          REQUIRED_METADATA.lock,
        ),
      );
    if (receipt.revision !== manifest.projectRevision)
      diagnostics.push(
        diagnostic(
          "artifact-revision-chain-mismatch",
          "Artifact project revision does not match its receipt",
          REQUIRED_METADATA.receipt,
        ),
      );
    if (receipt.kitVersion !== manifest.kitVersion)
      diagnostics.push(
        diagnostic(
          "artifact-kit-version-mismatch",
          "Artifact kit version does not match its receipt",
          REQUIRED_METADATA.receipt,
        ),
      );
  }

  const planByPath = new Map(
    (plan?.artifacts ?? []).map((artifact) => [artifact.target, artifact]),
  );
  const files = new Map<string, Uint8Array>();
  const seen = new Set<string>();
  if (
    manifest.files.some(
      (file, index) =>
        index > 0 &&
        (manifest.files[index - 1]?.path.localeCompare(file.path) ?? -1) >= 0,
    )
  )
    diagnostics.push(
      diagnostic(
        "artifact-file-order-invalid",
        "Artifact file inventory must be unique and sorted",
        "manifest.json",
      ),
    );
  for (const file of manifest.files) {
    if (!portable(file.path))
      diagnostics.push(
        diagnostic(
          "artifact-file-path-invalid",
          "Artifact file path is not portable",
          file.path,
        ),
      );
    if (seen.has(file.path))
      diagnostics.push(
        diagnostic(
          "duplicate-artifact-file",
          "Artifact manifest contains a duplicate path",
          file.path,
        ),
      );
    seen.add(file.path);
    const planned = planByPath.get(file.path);
    if (!planned || planned.ownership !== file.ownership)
      diagnostics.push(
        diagnostic(
          "artifact-plan-inventory-mismatch",
          "Artifact file does not match the plan inventory",
          file.path,
        ),
      );
    try {
      const bytes = await confinedFile(actualRoot, `files/${file.path}`);
      files.set(file.path, bytes);
      if (sha256(bytes) !== file.integrity)
        diagnostics.push(
          diagnostic(
            "artifact-file-integrity-mismatch",
            "Artifact file digest is invalid",
            file.path,
          ),
        );
      if (file.ownership === "managed" && planned?.integrity !== file.integrity)
        diagnostics.push(
          diagnostic(
            "managed-artifact-integrity-mismatch",
            "Managed artifact differs from its plan",
            file.path,
          ),
        );
    } catch {
      diagnostics.push(
        diagnostic(
          "artifact-file-invalid",
          "Artifact file is missing or not regular",
          file.path,
        ),
      );
    }
  }
  for (const path of planByPath.keys())
    if (!seen.has(path))
      diagnostics.push(
        diagnostic(
          "artifact-plan-inventory-mismatch",
          "Planned artifact is missing from the package",
          path,
        ),
      );

  try {
    const expected = new Set([
      "manifest.json",
      ...Object.values(REQUIRED_METADATA),
      ...manifest.files.map(({ path }) => `files/${path}`),
    ]);
    for (const path of await inventory(actualRoot))
      if (!expected.delete(path))
        diagnostics.push(
          diagnostic(
            "unexpected-artifact-file",
            "Artifact contains an undeclared file",
            path,
          ),
        );
    for (const path of expected)
      diagnostics.push(
        diagnostic(
          "missing-artifact-file",
          "Artifact is missing a declared file",
          path,
        ),
      );
  } catch {
    diagnostics.push(
      diagnostic(
        "unsafe-artifact-entry",
        "Artifact contains a symlink or non-regular entry",
      ),
    );
  }

  const sorted = [...diagnostics].sort((left, right) =>
    [left.path ?? "", left.code]
      .join("\0")
      .localeCompare([right.path ?? "", right.code].join("\0")),
  );
  return {
    ...(sorted.length || !plan || !lock || !receipt
      ? {}
      : {
          loaded: {
            manifest,
            plan,
            lock,
            receipt,
            files,
          },
        }),
    report: { ok: sorted.length === 0, diagnostics: sorted },
  };
}

/** Verify a portable artifact tree. */
export async function verifyPortableArtifact(
  artifactRoot: string,
): Promise<ValidationReport> {
  return (await loadArtifact(artifactRoot)).report;
}
