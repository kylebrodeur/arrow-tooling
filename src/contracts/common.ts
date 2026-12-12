/**
 * The shared scalars and the design IR node shapes.
 *
 * The node shapes are generic contracts: a source adapter and a target
 * adapter share them, and neither may import the other. The conventions
 * that interpret them live in `../ir/schema.js`.
 */

/** A digest over exact bytes: `sha256:<hex>`. */
export type Sha256Integrity = `sha256:${string}`;

/** The identity of a locked source: its own content digest. */
export type ProvenanceId = Sha256Integrity;

/**
 * Who owns a destination file.
 *
 * `managed` is owned by the tooling and must match the plan exactly.
 * `project` is owned by the consuming project and is never overwritten.
 */
export type Ownership = "managed" | "project";

/**
 * The kind of document a locked source is.
 *
 * The generic contracts carry no product vocabulary: callers name their
 * own document kinds, and the tooling never branches on them.
 */
export type SourceDocumentKind = string;

/** The revision a destination is expected to be at. */
export type TargetRevision = "absent" | "unmanaged" | Sha256Integrity;

/** JSON data. Non-finite numbers are refused by the canonicalizer. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

/** One finding from a validator or an adapter. */
export interface Diagnostic {
  code: string;
  severity: "info" | "warning" | "error";
  message: string;
  path?: string;
  details?: Record<string, JsonValue>;
}

/** The outcome of a verification or validation. */
export interface ValidationReport {
  ok: boolean;
  diagnostics: Diagnostic[];
}

/** A reference to a validator that a plan trusts. */
export type ValidationReference =
  | `validator:${string}/${string}`
  | `capability:${string}/${string}`;

/**
 * A design variable, carried by NAME.
 *
 * A variable that resolves to a hex value loses its intent, and the intent
 * is what maps to a CSS custom property. The value is carried for the
 * record only.
 */
export interface IRVariable {
  name: string;
  group: string;
  value: string;
  /** The variable's declared type, when the source names one. */
  type?: string;
  /** The variable this one aliases, by name, when the source declares it. */
  alias?: string;
  /** The source's own description, for the record. */
  description?: string;
}

/** What kind of node this is. */
export type IRNodeKind = "group" | "shape" | "text" | "vector" | "instance";

/** Which lane a node belongs to. */
export type IRLane = "atom" | "composite" | "screen" | "sheet" | "caption";

/** A point in the design's own coordinate space. */
export interface IRPoint {
  x: number;
  y: number;
}

/** A rectangle in the design's own coordinate space. */
export interface IRBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** How a node takes its size. */
export type IRResize =
  | { kind: "fill" }
  | { kind: "hug" }
  | { kind: "fixed"; width: number; height: number };

/** The flexbox-shaped layout a node declares. */
export interface IRLayout {
  direction: "row" | "column";
  gap: number;
  padding: { top: number; right: number; bottom: number; left: number };
  alignItems: "flex-start" | "center" | "flex-end" | "stretch";
  justifyContent: "flex-start" | "center" | "space-between" | "flex-end";
}

/** One node in the design. */
export interface IRNode {
  id: string;
  name: string;
  kind: IRNodeKind;
  bounds: IRBounds;
  resize: IRResize;
  layout?: IRLayout;
  children: IRNode[];
  context?: string;
  lane: IRLane;
  text?: string;
  variables?: string[];
}

/** A frame in the design: the thing that becomes a component. */
export interface IRFrame {
  id: string;
  name: string;
  states: string[];
  transitions: string[];
  root: IRNode;
}

/** A whole design document. */
export interface IRDocument {
  version: string;
  name: string;
  variables: IRVariable[];
  frames: IRFrame[];
  /** Free-text notes the source carried, for the record. */
  notes?: string;
}
