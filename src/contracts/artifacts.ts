/**
 * The portable artifact: a build that can be carried to another machine.
 *
 * The manifest is the artifact's self-description and its signature. It
 * names every file it carries, the digest of each, and who owns it, and it
 * chains to the plan, the lock and the receipt it was built from.
 */
import type { Ownership, Sha256Integrity } from "./common.js";

/** One carried file, with its digest and ownership. */
export interface PortableArtifactFile {
  path: string;
  integrity: Sha256Integrity;
  ownership: Ownership;
}

/** The managed metadata documents an artifact carries. */
export interface PortableArtifactMetadata {
  plan: {
    path: "metadata/project.plan.json";
    integrity: Sha256Integrity;
  };
  lock: {
    path: "metadata/project.lock.json";
    integrity: Sha256Integrity;
  };
  receipt: {
    path: "metadata/generation.json";
    integrity: Sha256Integrity;
  };
}

/** The artifact manifest: the file inventory and the integrity chain. */
export interface PortableArtifactManifest {
  schemaVersion: 1;
  kitVersion: string;
  projectRevision: Sha256Integrity;
  planIntegrity: Sha256Integrity;
  lockIntegrity: Sha256Integrity;
  metadata: PortableArtifactMetadata;
  files: PortableArtifactFile[];
  artifactIntegrity: Sha256Integrity;
}
