/**
 * The generic locked contracts, in one place.
 *
 * See `./common.js` for the shared scalars, `./provenance.js` for the
 * locked sources, `./plan.js` and `./receipts.js` for the build record,
 * and `./artifacts.js` for the portable package. The design IR node
 * shapes are here too, because a source adapter and a target adapter
 * share them and neither may import the other.
 */
export type {
  ArtifactSourceContributor,
  Diagnostic,
  GenerationArtifactReceipt,
  GenerationReceipt,
  IRBounds,
  IRDocument,
  IRFrame,
  IRLane,
  IRLayout,
  IRNode,
  IRNodeKind,
  IRPoint,
  IRResize,
  IRVariable,
  JsonValue,
  LockedResource,
  LockedResourceReference,
  LockedResourceReferenceFor,
  LockedSource,
  Ownership,
  PlanArtifact,
  PortableArtifactFile,
  PortableArtifactManifest,
  PortableArtifactMetadata,
  ProjectLock,
  ProjectPlan,
  ProvenanceId,
  Sha256Integrity,
  SourceDocumentKind,
  TargetRevision,
  ValidationReference,
  ValidationReport,
} from "./types.js";
