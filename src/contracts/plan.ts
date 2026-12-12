/**
 * The plan: what a build intends to produce.
 *
 * The plan is the contract a destination is checked against. A managed
 * artifact must equal its plan integrity exactly; a project artifact is
 * recorded but never written over. The plan is deliberately thin: the
 * recipe graph that produced it is resolved before this record exists.
 */
import type { ValidationReference } from "./common.js";
import type { PlanArtifact } from "./artifact.js";

/** One file a build produces. */
export type { PlanArtifact } from "./artifact.js";

/** A whole build plan. */
export interface ProjectPlan {
  schemaVersion: 1;
  validation?: ValidationReference[];
  artifacts: PlanArtifact[];
}
