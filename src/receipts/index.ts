/**
 * Receipt creation and verification.
 *
 * A receipt's revision is the digest of everything in the receipt except
 * the revision itself. That makes tampering visible without a signature:
 * change any recorded field and the revision stops matching.
 */
import type {
  GenerationArtifactReceipt,
  GenerationReceipt,
  ProjectLock,
  ProjectPlan,
  Sha256Integrity,
  TargetRevision,
} from "../contracts/index.js";
import { documentIntegrity } from "../integrity/index.js";

/** The receipt fields a revision is computed over. */
export type ReceiptPayload = Omit<GenerationReceipt, "revision">;

/** The revision of a receipt payload. */
export function receiptRevision(payload: ReceiptPayload): Sha256Integrity {
  return documentIntegrity(payload);
}

/** Build a receipt from what a build planned, locked and produced. */
export function createGenerationReceipt(input: {
  kitVersion: string;
  plan: ProjectPlan;
  lock: ProjectLock;
  previousRevision: TargetRevision;
  artifacts: GenerationArtifactReceipt[];
}): GenerationReceipt {
  const payload: ReceiptPayload = {
    schemaVersion: 1,
    kitVersion: input.kitVersion,
    planIntegrity: documentIntegrity(input.plan),
    lockIntegrity: documentIntegrity(input.lock),
    previousRevision: input.previousRevision,
    artifacts: input.artifacts,
  };
  return { ...payload, revision: receiptRevision(payload) };
}

/** Whether a receipt's revision still matches its own fields. */
export function verifyReceiptRevision(receipt: GenerationReceipt): boolean {
  const { revision, ...payload } = receipt;
  return revision === receiptRevision(payload);
}

/**
 * Whether a destination is at the revision a caller expects.
 *
 * A stale expected revision is refused rather than silently accepted: the
 * caller has to re-read the destination and decide what to do.
 */
export function revisionDiagnostics(
  observed: TargetRevision,
  expected: TargetRevision,
): Array<{ code: string; severity: "error"; message: string }> {
  return observed === expected
    ? []
    : [
        {
          code: "revision-mismatch",
          severity: "error",
          message: "Workspace revision does not match expectedRevision",
        },
      ];
}
