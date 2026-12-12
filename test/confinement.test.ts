import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  assertConfinedPath,
  isInside,
  isPortableTarget,
  resolveConfinedRealPath,
} from "../src/confinement.js";

describe("portable targets", () => {
  it("accepts a portable relative path", () => {
    for (const path of ["src/a.ts", "a", "a/b/c.txt"]) {
      expect(isPortableTarget(path), path).toBe(true);
    }
  });

  it("refuses every escape shape", () => {
    for (const path of [
      "/abs",
      "C:/x",
      "a\\b",
      "",
      ".",
      "..",
      "a/../b",
      "a/./b",
      "a/",
      "a//b",
      "//",
    ]) {
      expect(isPortableTarget(path), path).toBe(false);
    }
  });
});

describe("confined paths", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "arrow-tooling-confinement-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("knows what is lexically inside a parent", () => {
    expect(isInside("/a", "/a/b")).toBe(true);
    expect(isInside("/a", "/a")).toBe(true);
    expect(isInside("/a", "/b")).toBe(false);
    expect(isInside("/a", "/a/../../etc")).toBe(false);
    expect(isInside("/a", "C:/elsewhere")).toBe(false);
  });

  it("asserts a confined path and throws on escape", () => {
    expect(() => assertConfinedPath(root, "src/a.ts")).not.toThrow();
    expect(() => assertConfinedPath(root, "../escape.txt")).toThrow(
      /portable|escape/i,
    );
  });

  it("resolves a confined path to its real location", async () => {
    await mkdir(join(root, "src"));
    await writeFile(join(root, "src", "a.txt"), "alpha");
    expect(await resolveConfinedRealPath(root, "src/a.txt")).toBe(
      join(await realpath(root), "src", "a.txt"),
    );
  });

  it("refuses a symlink that escapes the root", async () => {
    const outside = await mkdtemp(join(tmpdir(), "arrow-tooling-outside-"));
    await symlink(outside, join(root, "escape"));
    await expect(
      resolveConfinedRealPath(root, "escape/evil.txt"),
    ).rejects.toThrow(/escape/i);
    await rm(outside, { recursive: true, force: true });
  });

  it("refuses a target that is not portable", async () => {
    await expect(resolveConfinedRealPath(root, "../evil.txt")).rejects.toThrow(
      /portable/i,
    );
  });
});
