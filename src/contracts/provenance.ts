/**
 * Where a locked source came from.
 *
 * The identity of a source is its content digest, so two runs that read
 * the same bytes are the same source whatever path they read them from.
 */
import type {
  ProvenanceId,
  Sha256Integrity,
  SourceDocumentKind,
} from "./common.js";

/** A locked source, by how it was fetched. */
export type LockedSource =
  | {
      kind: "builtin";
      id: string;
      version: string;
      path: string;
      integrity: Sha256Integrity;
    }
  | { kind: "file"; root: string; path: string; integrity: Sha256Integrity }
  | {
      kind: "package";
      name: string;
      version: string;
      path: string;
      integrity: Sha256Integrity;
    }
  | {
      kind: "git";
      url: string;
      revision: string;
      path: string;
      integrity: Sha256Integrity;
    };

/** A reference to a locked resource of one document kind. */
export interface LockedResourceReferenceFor<K extends SourceDocumentKind> {
  provenanceId: ProvenanceId;
  kind: K;
  id: string;
  version: string;
}

/** A reference to a locked resource, of any document kind. */
export type LockedResourceReference<
  K extends SourceDocumentKind = SourceDocumentKind,
> = K extends SourceDocumentKind ? LockedResourceReferenceFor<K> : never;

/** A locked resource: a reference plus the source it was locked from. */
export type LockedResource<K extends SourceDocumentKind = SourceDocumentKind> =
  K extends SourceDocumentKind
    ? LockedResourceReferenceFor<K> & { source: LockedSource }
    : never;

/**
 * One source file that contributed to an artifact.
 *
 * `sourcePath` is normalized and relative to the resource's source root,
 * so a contributor is portable across machines.
 */
export interface ArtifactSourceContributor {
  resource: LockedResourceReference;
  appInstanceId?: string;
  sourcePath: string;
  integrity: Sha256Integrity;
}

/** The lock: every resource a build read, with its source. */
export interface ProjectLock {
  schemaVersion: 1;
  resources: LockedResource[];
}
