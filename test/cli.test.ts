/**
 * The command surface: thin commands over materializeArtifact and
 * validateWorkspace.
 */
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { packageWorkspace } from "../src/artifacts/index.js";
import { planFor } from "./helpers/artifact.js";

const execute = promisify(execFile);
const bin = join(process.cwd(), "bin", "arrow-tooling.mjs");

describe("the command surface", () => {
  let root: string;

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "arrow-tooling-cli-")));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("materializes an artifact into a destination", async () => {
    const workspace = join(root, "ws");
    await mkdir(join(workspace, "gen"), { recursive: true });
    await writeFile(join(workspace, "gen", "a.txt"), "alpha");
    const { plan, lock } = planFor([
      { target: "gen/a.txt", content: "alpha", ownership: "managed" },
    ]);
    await packageWorkspace({
      root: workspace,
      outputDirectory: join(root, "out"),
      plan,
      lock,
      kitVersion: "9.9.9",
    });
    const { stdout } = await execute(process.execPath, [
      bin,
      "materialize",
      "--artifact",
      join(root, "out"),
      "--destination",
      join(root, "dest"),
    ]);
    expect(JSON.parse(stdout)).toMatchObject({ ok: true });
    expect(await readFile(join(root, "dest", "gen", "a.txt"), "utf8")).toBe(
      "alpha",
    );
    expect(
      await readFile(join(root, "dest", "metadata", "generation.json"), "utf8"),
    ).toBeTruthy();
  });

  it("reports a rejected materialization with its diagnostics", async () => {
    const { stdout } = await execute(process.execPath, [
      bin,
      "materialize",
      "--artifact",
      join(root, "missing"),
      "--destination",
      join(root, "dest"),
    ]).catch((error) => error as { stdout: string });
    const report = JSON.parse(stdout) as {
      ok: boolean;
      diagnostics: Array<{ code: string }>;
    };
    expect(report.ok).toBe(false);
    expect(report.diagnostics.map((d) => d.code)).toContain(
      "invalid-artifact-root",
    );
  });

  it("validates a workspace through the neutral factories", async () => {
    const workspace = join(root, "ws");
    await mkdir(join(workspace, "app"), { recursive: true });
    await writeFile(
      join(workspace, "app", "index.html"),
      '<html><body><script type="module" src="./main.js"></script></body></html>',
    );
    await writeFile(join(workspace, "app", "main.js"), 'import "./style.css";\n');
    await writeFile(
      join(workspace, "app", "style.css"),
      ".scoped-a { color: red }\n",
    );
    await writeFile(
      join(workspace, "app", "orphan.css"),
      ".scoped-b { color: blue }\n",
    );
    const validators = join(root, "validators.json");
    await writeFile(
      validators,
      JSON.stringify([
        {
          id: "validator:arrow-tooling/orphaned-css",
          configuration: { sourceRoots: ["app"], selectorScope: ".scoped" },
        },
      ]),
    );
    const failure = await execute(process.execPath, [
      bin,
      "validate",
      "--root",
      workspace,
      "--validators",
      validators,
    ]).catch((error) => error as { stdout: string });
    const report = JSON.parse(failure.stdout) as {
      ok: boolean;
      diagnostics: Array<{ code: string }>;
    };
    expect(report.ok).toBe(false);
    expect(report.diagnostics.map((d) => d.code)).toContain("orphaned-css");

    const { stdout } = await execute(process.execPath, [
      bin,
      "validate",
      "--root",
      workspace,
    ]);
    expect(JSON.parse(stdout)).toMatchObject({ ok: true });
  });
});
