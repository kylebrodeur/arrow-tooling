import { describe, expect, it } from "vitest";
import {
  CONVENTIONS,
  contextField,
  laneFor,
  statesFor,
  transitionsFor,
  type IRFrame,
  type IRNode,
} from "../src/ir/schema.js";
import { arrowTarget } from "../src/adapters/arrow.js";

function node(partial: Partial<IRNode> & { name: string }): IRNode {
  return {
    id: partial.name,
    kind: "group",
    bounds: { x: 0, y: 0, width: 100, height: 40 },
    resize: { kind: "fixed", width: 100, height: 40 },
    children: [],
    lane: "atom",
    ...partial,
  } as IRNode;
}

describe("the conventions", () => {
  it("reads the lane from the name prefix", () => {
    expect(laneFor(node({ name: "A/Meter" }))).toBe("atom");
    expect(laneFor(node({ name: "C/Reticle Zone" }))).toBe("composite");
    expect(laneFor(node({ name: "cap Eyebrow" }))).toBe("caption");
  });

  it("inspects an unprefixed name rather than guessing", () => {
    // A node with children is a composite. A node without is an atom.
    expect(laneFor(node({ name: "Eyebrow" }))).toBe("atom");
    expect(
      laneFor(node({ name: "Eyebrow", kind: "group", children: [node({ name: "A/Inner" })] })),
    ).toBe("composite");
  });

  it("lets the context channel override the name", () => {
    expect(laneFor(node({ name: "Thing", context: "lane: screen" }))).toBe("screen");
  });

  it("reads the states out of a frame name", () => {
    expect(statesFor("Capture · Scanning")).toEqual(["Scanning"]);
    expect(statesFor("Capture")).toEqual([""]);
  });

  it("reads the transitions out of the context channel", () => {
    expect(transitionsFor("flow: S2A → S2B")).toEqual(["S2A → S2B"]);
    expect(transitionsFor("lane: atom")).toEqual([]);
    expect(transitionsFor(undefined)).toEqual([]);
  });

  it("reads one field out of the context channel", () => {
    const context = "target: MetricCard\nrole: button\nlane: atom";
    expect(contextField(context, "target")).toBe("MetricCard");
    expect(contextField(context, "role")).toBe("button");
    expect(contextField(context, "missing")).toBe(null);
  });
});

describe("the Arrow target adapter", () => {
  it("emits a component that mounts, updates and disposes", async () => {
    const frame: IRFrame = {
      id: "S2A",
      name: "MetricCard",
      states: [""],
      transitions: [],
      root: node({
        name: "A/Metric",
        children: [node({ name: "A/Value", kind: "text", text: "42" })],
      }),
    };

    const code = await arrowTarget.emit(frame, { classPrefix: "arrow" });

    // The emitted import is text, not a dependency of this package.
    expect(code).toContain('import { html } from "@arrow-js/core";');
    // It imports the contract, so the emitted component is the family's.
    expect(code).toContain('import type { ComponentHandle } from "arrow-components";');
    // It has the handle's three methods.
    expect(code).toContain("function update(next:");
    expect(code).toContain("function dispose(): void");
    expect(code).toContain("root.replaceChildren();");
    // The dispose is idempotent and the update after it is a no-op.
    expect(code).toContain("if (disposed) return;");
  });

  it("never ports a caption", async () => {
    const frame: IRFrame = {
      id: "S2A",
      name: "Card",
      states: [""],
      transitions: [],
      root: node({
        name: "A/Card",
        children: [
          node({ name: "A/Title", kind: "text", text: "Hi" }),
          node({ name: "cap A caption", kind: "text", text: "docs only" }),
        ],
      }),
    };

    const code = await arrowTarget.emit(frame, {});
    expect(code).toContain("Hi");
    expect(code).not.toContain("docs only");
  });

  it("carries the tokens by name, not by value", async () => {
    const frame: IRFrame = {
      id: "S2A",
      name: "Card",
      states: [""],
      transitions: [],
      root: node({
        name: "A/Card",
        children: [node({ name: "A/Fill", kind: "shape", variables: ["surface-card"] })],
      }),
    };

    const code = await arrowTarget.emit(frame, {});
    expect(code).toContain("--surface-card");
    // The resolved value never appears, because a resolved value loses the
    // token's intent.
    expect(code).not.toContain("#25201b");
  });

  it("writes a whole attribute value, never part of one", async () => {
    const frame: IRFrame = {
      id: "S2A",
      name: "Card",
      states: [""],
      transitions: [],
      root: node({ name: "A/Card" }),
    };

    const code = await arrowTarget.emit(frame, {});
    // A partial attribute value throws at render. The emitted class is a
    // whole literal.
    expect(code).toContain('class="arrow-atom-card"');
    expect(code).not.toMatch(/class="[^"]*\$\{/);
  });

  it("names the component after the frame, with the state", async () => {
    const frame: IRFrame = {
      id: "S2A",
      name: "Capture · Scanning",
      states: ["Scanning"],
      transitions: [],
      root: node({ name: "A/Capture" }),
    };

    const code = await arrowTarget.emit(frame, {});
    expect(code).toContain("export function mountCapture(");
    expect(code).toContain('state: "Scanning";');
  });
});
