/**
 * Portable artifacts: verification and confined materialization.
 *
 * `verifyPortableArtifact` checks the whole integrity chain of a packaged
 * build. `materializeArtifacts` assembles artifacts from locked sources,
 * and `materializeInto` writes a verified artifact into a destination
 * with the ownership rules that keep project bytes safe.
 */
export {
  materializeArtifacts,
  type MaterializedArtifact,
  type MaterializationResult,
  type MaterializationRuntime,
} from "./materialize.js";
export {
  materializeInto,
  type MaterializeIntoInput,
  type MaterializeIntoResult,
} from "./write.js";export {
  packageWorkspace,
  type PackageWorkspaceInput,
} from "./package.js";
export {
  materializeArtifact,
  type MaterializeArtifactInput,
  type MaterializeResult,
} from "./port.js";
export {
  loadArtifact,
  verifyPortableArtifact,
  type LoadedArtifact,
} from "./verify.js";

