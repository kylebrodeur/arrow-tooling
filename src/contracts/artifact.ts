/**
 * One planned artifact and its source contributors.
 */
import type { Ownership, Sha256Integrity } from "./common.js";
import type { ArtifactSourceContributor } from "./provenance.js";

/** One file a build produces, with who contributed to it. */
export interface PlanArtifact {
  target: string;
  integrity: Sha256Integrity;
  ownership: Ownership;
  contributors: ArtifactSourceContributor[];
}
