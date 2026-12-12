import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createNodeAtomicPromotionOps,
  nodeAtomicPromotionOps,
  type RenameNoReplaceResult,
} from "../src/promotion.js";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "arrow-tooling-promotion-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function collision(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(code), { code });
}

describe("atomic promotion", () => {
  it("links, fsyncs the directory, unlinks the staged name, and fsyncs again", async () => {
    const source = join(root, "staged");
    const destination = join(root, "published");
    await writeFile(source, "bytes");
    const events: string[] = [];
    const ops = createNodeAtomicPromotionOps({
      async link(from, to) {
        events.push(`link:${from}->${to}`);
      },
      async fsyncDirectory(path) {
        events.push(`fsync:${path}`);
      },
      async unlink(path) {
        events.push(`unlink:${path}`);
      },
    });
    await expect(
      ops.promoteFileNoReplace(source, destination),
    ).resolves.toEqual({ kind: "renamed" } satisfies RenameNoReplaceResult);
    expect(events).toEqual([
      `link:${source}->${destination}`,
      `fsync:${root}`,
      `unlink:${source}`,
      `fsync:${root}`,
    ]);
  });

  it("reports destination-exists on a collision without unlinking", async () => {
    for (const code of ["EEXIST", "ENOTEMPTY"]) {
      const unlinks: string[] = [];
      const ops = createNodeAtomicPromotionOps({
        async link() {
          throw collision(code);
        },
        async unlink(path) {
          unlinks.push(path);
        },
        async fsyncDirectory() {},
      });
      await expect(
        ops.promoteFileNoReplace("/staged", "/published"),
      ).resolves.toEqual({ kind: "destination-exists" });
      expect(unlinks).toEqual([]);
    }
  });

  it("reports PUBLICATION_CLEANUP_UNCERTAIN when the staged name cannot be removed", async () => {
    const ops = createNodeAtomicPromotionOps({
      async link() {},
      async fsyncDirectory() {},
      async unlink() {
        throw Object.assign(new Error("cleanup failed"), { code: "EIO" });
      },
    });
    const error = await ops
      .promoteFileNoReplace("/staged", "/published")
      .then(
        () => null,
        (thrown: unknown) => thrown as Error & { code?: string },
      );
    expect(error?.code).toBe("PUBLICATION_CLEANUP_UNCERTAIN");
  });

  it("promotes a real file through the default node operations", async () => {
    const source = join(root, "source");
    const destination = join(root, "destination");
    await writeFile(source, "new bytes");
    await expect(
      nodeAtomicPromotionOps.promoteFileNoReplace(source, destination),
    ).resolves.toEqual({ kind: "renamed" });
  });
});
