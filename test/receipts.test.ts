import { describe, expect, it } from "vitest";
import type {
  GenerationReceipt,
  ProjectLock,
  ProjectPlan,
} from "../src/contracts/index.js";
import { documentIntegrity } from "../src/integrity/index.js";
import {
  createGenerationReceipt,
  receiptRevision,
  revisionDiagnostics,
  verifyReceiptRevision,
} from "../src/receipts/index.js";

const plan: ProjectPlan = { schemaVersion: 1, artifacts: [] };
const lock: ProjectLock = { schemaVersion: 1, resources: [] };

function receipt(): GenerationReceipt {
  return createGenerationReceipt({
    kitVersion: "1.2.3",
    plan,
    lock,
    previousRevision: "absent",
    artifacts: [],
  });
}

describe("generation receipts", () => {
  it("creates a revision over the receipt payload", () => {
    const created = receipt();
    const { revision, ...payload } = created;
    expect(revision).toBe(receiptRevision(payload));
    expect(created.planIntegrity).toBe(documentIntegrity(plan));
    expect(created.lockIntegrity).toBe(documentIntegrity(lock));
    expect(created.previousRevision).toBe("absent");
    expect(verifyReceiptRevision(created)).toBe(true);
  });

  it("refuses a tampered receipt", () => {
    const created = receipt();
    expect(verifyReceiptRevision({ ...created, kitVersion: "9.9.9" })).toBe(
      false,
    );
    expect(verifyReceiptRevision({ ...created, previousRevision: "unmanaged" })).toBe(
      false,
    );
    expect(
      verifyReceiptRevision({
        ...created,
        artifacts: [
          {
            target: "a.txt",
            plannedIntegrity: "sha256:0",
            observedIntegrity: "sha256:0",
            ownership: "managed",
            contributors: [],
          },
        ],
      }),
    ).toBe(false);
  });

  it("chains a receipt to the revision it replaced", () => {
    const first = receipt();
    const second = createGenerationReceipt({
      kitVersion: "1.2.3",
      plan,
      lock,
      previousRevision: first.revision,
      artifacts: [],
    });
    expect(second.previousRevision).toBe(first.revision);
    expect(second.revision).not.toBe(first.revision);
    expect(verifyReceiptRevision(second)).toBe(true);
  });

  it("reports a stale expected revision", () => {
    const created = receipt();
    expect(revisionDiagnostics("absent", "absent")).toEqual([]);
    expect(revisionDiagnostics(created.revision, created.revision)).toEqual([]);
    const stale = revisionDiagnostics(created.revision, "absent");
    expect(stale).toHaveLength(1);
    expect(stale[0]?.code).toBe("revision-mismatch");
  });
});
