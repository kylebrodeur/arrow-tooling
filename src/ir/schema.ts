/**
 * The design IR: a source-neutral intermediate representation.
 *
 * A port is a pipeline: a SOURCE adapter reads a design file into this
 * shape, and a TARGET adapter writes it out as code. The IR is the
 * contract between them, so adding a source format does not touch the
 * Arrow side, and adding a target does not touch the source side.
 *
 * WHY AN IR AT ALL, RATHER THAN READING THE SOURCE DIRECTLY.
 *
 * The hard parts of a design-to-code port are the same whatever the
 * source format is: preserving the design's tokens instead of their
 * resolved values, reading the layout geometry, and finding the semantic
 * intent of each node. If each source format solved those separately,
 * every target would inherit every source format's quirks.
 *
 * WHAT THE IR CARRIES.
 *
 * - The node tree, with bounds, layout and fills.
 * - The variables, BY NAME, never resolved to values.
 * - The semantic channel: a free-text annotation per node that says what
 *   the node is for.
 * - The conventions: which nodes are atoms, which are composites, which
 *   are captions that are never ported.
 */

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
  /** Fill the container: a percentage, or a flex grow. */
  | { kind: "fill" }
  /** Shrink-wrap the children. */
  | { kind: "hug" }
  /** A fixed size. */
  | { kind: "fixed"; width: number; height: number };

/** The flexbox-shaped layout a node declares. */
export interface IRLayout {
  direction: "row" | "column";
  gap: number;
  padding: { top: number; right: number; bottom: number; left: number };
  alignItems: "flex-start" | "center" | "flex-end" | "stretch";
  justifyContent: "flex-start" | "center" | "space-between" | "flex-end";
}

/** What kind of node this is. */
export type IRNodeKind = "group" | "shape" | "text" | "vector" | "instance";

/** Which lane a node belongs to. */
export type IRLane = "atom" | "composite" | "screen" | "sheet" | "caption";

/** A design variable, by NAME. */
export interface IRVariable {
  /** The variable's name, without the `$`. */
  name: string;
  /** The group's name: `colors`, `typography`, `spacing`. */
  group: string;
  /** The value it holds in the source, for reference. */
  value: string;
}

/** One node in the design. */
export interface IRNode {
  /** The node's id, unique within the document. */
  id: string;
  /** The node's name. The conventions are read from it. */
  name: string;
  kind: IRNodeKind;
  /** Where the node sits. */
  bounds: IRBounds;
  /** How the node takes its size. */
  resize: IRResize;
  /** The node's layout, when it has children. */
  layout?: IRLayout;
  /** The node's children, in order. */
  children: IRNode[];
  /**
   * The semantic channel.
   *
   * A free-text annotation the source file carries, read as key-prefixed
   * lines: `target:`, `role:`, `lane:`, `state:`, `flow:`. It is the
   * channel for everything that is NOT identity, because identity lives in
   * the name.
   */
  context?: string;
  /** The lane the conventions put this node in. */
  lane: IRLane;
  /** The text, when the node is a text node. */
  text?: string;
  /** The variables this node's fills and strokes reference, by name. */
  variables?: string[];
}

/** A frame in the design: the thing that becomes a component. */
export interface IRFrame {
  id: string;
  name: string;
  /** The screen's states, from the conventions in the name. */
  states: string[];
  /** The transitions out of this screen, from the context channel. */
  transitions: string[];
  root: IRNode;
}

/** A whole design document. */
export interface IRDocument {
  /** The source format's version string, for the record. */
  version: string;
  /** The document's name. */
  name: string;
  /** The variables, by name. */
  variables: IRVariable[];
  /** The frames, in document order. */
  frames: IRFrame[];
}

/**
 * The source adapter: reads a design file into the IR.
 *
 * An adapter is the ONLY thing that knows a source format. Nothing else
 * in the tooling asks what format a document came from.
 */
export interface SourceAdapter {
  /** The format's name, for the record. */
  readonly format: string;
  /** The file extensions this adapter reads. */
  readonly extensions: readonly string[];
  /**
   * Read a design file into the IR.
   *
   * @throws when the file is not in this format, or cannot be read. A
   * half-read document is worse than a failure, because every later step
   * would produce a plausible and wrong result.
   */
  read(path: string): Promise<IRDocument>;
}

/**
 * The target adapter: writes the IR out as code.
 *
 * A target adapter is the only thing that knows a target runtime.
 */
export interface TargetAdapter {
  /** The runtime's name. */
  readonly target: string;
  /** The file extension the output uses. */
  readonly extension: string;
  /** Write one frame as source code. */
  emit(frame: IRFrame, options: EmitOptions): Promise<string>;
}

/** What a target adapter is told about the emission. */
export interface EmitOptions {
  /** The variable names that become CSS custom properties. */
  readonly tokenPrefix?: string;
  /** The class prefix for the emitted components. */
  readonly classPrefix?: string;
  /** The semantic role to use when the IR does not name one. */
  readonly defaultRole?: string;
}

/**
 * The conventions, read from a node's name.
 *
 * These are the rules that decide what a node IS, and they are the same
 * whatever the source format is, which is why they live here rather than
 * in an adapter.
 */
export const CONVENTIONS = {
  /** A primitive. Goes to the shared component directory. */
  atomPrefix: "A/",
  /** A composition. Goes to the feature directory. */
  compositePrefix: "C/",
  /** A documentation label. Never ported. */
  captionPrefix: "cap ",
  /** The separator between a name and a state. */
  stateSeparator: "·",
} as const;

/**
 * The lane a node belongs to, from its name.
 *
 * An unprefixed name is INSPECTED rather than guessed: a node with
 * children is a composite and a node without is an atom.
 */
export function laneFor(node: IRNode): IRLane {
  const name = node.name.trim();

  if (name.startsWith(CONVENTIONS.captionPrefix)) return "caption";
  if (name.startsWith(CONVENTIONS.atomPrefix)) return "atom";
  if (name.startsWith(CONVENTIONS.compositePrefix)) return "composite";

  // The context channel can override the name.
  const declared = /^\s*lane:\s*(atom|composite|screen|sheet)/m.exec(node.context ?? "");
  if (declared) return declared[1] as IRLane;

  if (node.kind === "group" && node.children.length > 0) return "composite";
  return "atom";
}

/**
 * The states in a frame's name.
 *
 * A frame called `Capture · Scanning` is the scanning state of the
 * capture screen. The separator is a middot, and a frame without one has
 * a single unnamed state.
 */
export function statesFor(frameName: string): string[] {
  const parts = frameName.split(CONVENTIONS.stateSeparator);
  if (parts.length === 1) return [""];
  return parts.slice(1).map((part) => part.trim()).filter(Boolean);
}

/**
 * The transitions in a frame's context channel.
 *
 * The context is read as key-prefixed lines, and the flow line carries
 * the transitions.
 */
export function transitionsFor(context: string | undefined): string[] {
  if (!context) return [];
  const match = /^\s*flow:\s*(.+)$/m.exec(context);
  if (!match) return [];
  return (match[1] ?? "")
    .split("·")
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * A field in the context channel.
 *
 * The channel is free text with key-prefixed lines, so a reader asks for
 * one key at a time.
 */
export function contextField(context: string | undefined, key: string): string | null {
  if (!context) return null;
  const match = new RegExp(`^\\s*${key}:\\s*(.+)$`, "m").exec(context);
  return match ? (match[1] ?? "").trim() : null;
}
