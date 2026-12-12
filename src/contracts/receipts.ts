/**
 * The receipt: what a build actually did.
 *
 * A receipt records the revision it produced, the revision it replaced,
 * and for every artifact the integrity it planned and the integrity it
 * observed at the destination. That difference is the whole point: a
 * managed file that drifted is visible in the record.
 */
import type { Ownership, Sha256Integrity, TargetRevision } from "./common.js";
import type { ArtifactSourceContributor } from "./provenance.js";

/** One artifact in a generation receipt. */
export interface GenerationArtifactReceipt {
  target: string;
  plannedIntegrity: Sha256Integrity;
  observedIntegrity: Sha256Integrity;
  ownership: Ownership;
  contributors: ArtifactSourceContributor[];
}

/** A generation receipt for one build. */
export interface GenerationReceipt {
  schemaVersion: 1;
  kitVersion: string;
  planIntegrity: Sha256Integrity;
  lockIntegrity: Sha256Integrity;
  previousRevision: TargetRevision;
  revision: Sha256Integrity;
  artifacts: GenerationArtifactReceipt[];
}
