/**
 * The design IR: a source-neutral intermediate representation.
 *
 * A port is a pipeline: a SOURCE adapter reads a design file into this
 * shape, and a TARGET adapter writes it out as code. The IR is the
 * contract between them, so adding a source format does not touch the
 * Arrow side, and adding a target does not touch the source side.
 *
 * The node shapes themselves are generic contracts and live in
 * `../contracts/common.js`. This module adds the conventions: the rules
 * that decide what a node IS, which are the same whatever the source
 * format is.
 */
import type {
  IRDocument,
  IRFrame,
  IRLane,
  IRNode,
} from "../contracts/common.js";

export type {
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
} from "../contracts/common.js";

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
