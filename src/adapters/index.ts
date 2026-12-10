/**
 * The adapters.
 *
 * A source adapter reads a design file into the IR. A target adapter
 * writes the IR out as code. Nothing else in the tooling asks what
 * format a document came from or what runtime it is going to.
 */

export { arrowTarget } from "./arrow.js";
export type { SourceAdapter, TargetAdapter, EmitOptions } from "../ir/schema.js";
