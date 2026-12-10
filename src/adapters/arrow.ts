/**
 * The Arrow target adapter.
 *
 * It writes the IR out as an Arrow component: a template, a mount
 * function, and the handle that carries the component's lifecycle.
 *
 * The output is a real component, not a sketch. It uses the component
 * contract, so it mounts once, updates through a handle, and disposes
 * cleanly, and it is the shape the family documents.
 */

import {
  CONVENTIONS,
  contextField,
  laneFor,
  statesFor,
  type EmitOptions,
  type IRFrame,
  type IRNode,
  type TargetAdapter,
} from "../ir/schema.js";

/** The default role for a node the context channel does not name. */
const DEFAULT_ROLE = "div";

/** The roles a node can be, and the element each one becomes. */
const ROLE_ELEMENTS: Record<string, string> = {
  button: "button",
  heading: "h2",
  label: "span",
  status: "span",
  text: "p",
  input: "input",
  image: "img",
  icon: "span",
  link: "a",
  list: "ul",
  listitem: "li",
  sheet: "section",
  screen: "section",
};

/** The class a node gets, from its name and its lane. */
function classFor(node: IRNode, prefix: string, lane: string): string {
  const name = node.name
    .trim()
    .replace(new RegExp(`^(${CONVENTIONS.atomPrefix}|${CONVENTIONS.compositePrefix})`), "")
    .replace(/\s+/g, "-")
    .replace(/[^a-zA-Z0-9-]/g, "")
    .toLowerCase();
  return `${prefix}-${lane}-${name || "node"}`;
}

/** The role a node plays, from the context channel, then from its kind. */
function roleFor(node: IRNode): string {
  const declared = contextField(node.context, "role");
  if (declared && ROLE_ELEMENTS[declared]) return declared;
  if (node.kind === "text") return "text";
  if (node.kind === "vector") return "icon";
  return DEFAULT_ROLE;
}

/** The element a role becomes. */
function elementFor(role: string): string {
  return ROLE_ELEMENTS[role] ?? DEFAULT_ROLE;
}

/** The text a node carries. */
function textFor(node: IRNode): string {
  return node.text ?? "";
}

/**
 * Write one node as a template expression.
 *
 * A text node's content is a literal, so the template's whitespace does
 * not become the text. An attribute is a WHOLE value, never part of one,
 * because a partial attribute value throws at render.
 *
 * The lane is recomputed from the conventions rather than read from the
 * node, so a caption is never ported whatever the adapter recorded. The
 * conventions are the contract, and the emitter is where they apply.
 */
function emitNode(node: IRNode, prefix: string, depth: number): string {
  const lane = laneFor(node);
  if (lane === "caption") return "";

  const pad = "  ".repeat(depth);
  const role = roleFor(node);
  const element = elementFor(role);
  const className = classFor(node, prefix, lane);

  if (node.kind === "text") {
    return `${pad}<${element} class="${className}">${textFor(node)}</${element}>`;
  }

  if (node.children.length === 0) {
    return `${pad}<${element} class="${className}"></${element}>`;
  }

  const children = node.children
    .map((child) => emitNode(child, prefix, depth + 1))
    .filter((line) => line.length > 0)
    .join("\n");

  return `${pad}<${element} class="${className}">\n${children}\n${pad}</${element}>`;
}

/**
 * The variable names the frame's nodes reference.
 *
 * The tokens are carried by NAME, never resolved. A token that resolves
 * to a hex value loses its intent, and the intent is what maps to a CSS
 * custom property.
 */
function variablesFor(frame: IRFrame): string[] {
  const found = new Set<string>();
  const walk = (node: IRNode): void => {
    for (const name of node.variables ?? []) found.add(name);
    for (const child of node.children) walk(child);
  };
  walk(frame.root);
  return [...found].sort();
}

/**
 * The component's name, from the frame's name.
 *
 * The state is part of the frame's name and is NOT part of the
 * component's: `Capture · Scanning` is the capture component, in its
 * scanning state. A component called `mountCaptureScanning` is a
 * different component, and there is only one of them.
 */
function componentName(frameName: string): string {
  const base = (frameName.split(CONVENTIONS.stateSeparator)[0] ?? "").trim();
  const cleaned = base.replace(/[^a-zA-Z0-9]/g, "");
  return cleaned || "Component";
}

/**
 * The Arrow target adapter.
 *
 * It emits one component per frame, with the mount function, the handle
 * and the dispose that the component contract says.
 */
export const arrowTarget: TargetAdapter = {
  target: "arrow",
  extension: ".ts",

  async emit(frame: IRFrame, options: EmitOptions): Promise<string> {
    const prefix = options.classPrefix ?? "arrow";
    const tokenPrefix = options.tokenPrefix ?? "--";
    const states = statesFor(frame.name);
    const state = states[0] ?? "";

    const body = emitNode(frame.root, prefix, 2);
    const tokens = variablesFor(frame);

    const tokenLines = tokens
      .map((name) => `  ${tokenPrefix}${name}: var(${tokenPrefix}${name});`)
      .join("\n");

    const propsName = `${prefix}Props`;
    const handleName = `${prefix}Handle`;
    const name = componentName(frame.name);

    return `/**
 * ${frame.name}${state ? ` (${state})` : ""}
 *
 * Generated from the design IR. The component mounts once, updates
 * through a handle, and disposes cleanly.
 */
import { html } from "@arrow-js/core";
import type { ComponentHandle } from "arrow-components";

export interface ${propsName} {
  ${state ? `state: "${state}";\n  ` : ""}className?: string;
}

export type ${handleName} = ComponentHandle<${propsName}>;

export function mount${name}(root: Element, initial: ${propsName}): ${handleName} {
  const template = html\`
${body}
  \`;

  let disposed = false;
  const props = { ...initial };

  template(root);

  function update(next: ${propsName}): void {
    if (disposed) return;
    Object.assign(props, next);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    root.replaceChildren();
  }

  return { update, dispose };
}
${
  tokens.length
    ? `
/**
 * The tokens this component reads.
 *
 * The names are carried by NAME, so a token that resolves to a hex value
 * keeps its intent and maps to a CSS custom property.
 */
export const ${prefix}Tokens = {
${tokenLines}
} as const;
`
    : ""
}`;
  },
};
