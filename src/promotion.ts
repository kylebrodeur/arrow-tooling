/**
 * Atomic promotion.
 *
 * A publication is a hard link into place, an fsync of the destination
 * directory, then removal of the staged name and one more fsync. The
 * order is the whole point: the destination link is durable before the
 * only other name for those bytes goes away. A collision never replaces
 * an existing file, and a cleanup that cannot be proven is reported as
 * unproven rather than reported as success.
 */
import { link, open, unlink } from "node:fs/promises";
import { dirname } from "node:path";

/** What promoting one file found. */
export type RenameNoReplaceResult =
  | { kind: "renamed" }
  | { kind: "destination-exists" };

/** The file operations one promotion needs. */
export interface AtomicPromotionOps {
  promoteFileNoReplace(
    source: string,
    destination: string,
  ): Promise<RenameNoReplaceResult>;
}

/**
 * The error code a failed staged-name cleanup carries.
 *
 * Publication itself completed; only the cleanup is unproven.
 */
export const PUBLICATION_CLEANUP_UNCERTAIN = "PUBLICATION_CLEANUP_UNCERTAIN";

/** The node operations a promotion runs on, overridable for tests. */
export interface NodeAtomicPromotionDependencies {
  link(source: string, destination: string): Promise<void>;
  unlink(path: string): Promise<void>;
  fsyncDirectory(path: string): Promise<void>;
}

async function fsyncDirectory(path: string): Promise<void> {
  const handle = await open(path, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function isCollision(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "EEXIST" || code === "ENOTEMPTY";
}

/** Promotion operations over the node filesystem. */
export function createNodeAtomicPromotionOps(
  overrides: Partial<NodeAtomicPromotionDependencies> = {},
): AtomicPromotionOps {
  const dependencies: NodeAtomicPromotionDependencies = {
    link,
    unlink,
    fsyncDirectory,
    ...overrides,
  };
  return {
    async promoteFileNoReplace(source, destination) {
      try {
        await dependencies.link(source, destination);
      } catch (error) {
        if (isCollision(error)) return { kind: "destination-exists" };
        throw error;
      }
      await dependencies.fsyncDirectory(dirname(destination));
      try {
        await dependencies.unlink(source);
      } catch (error) {
        throw Object.assign(
          new Error(
            `Publication completed but staged-name cleanup is unproven: ${
              error instanceof Error ? error.message : String(error)
            }`,
            { cause: error },
          ),
          { code: PUBLICATION_CLEANUP_UNCERTAIN },
        );
      }
      await dependencies.fsyncDirectory(dirname(source));
      return { kind: "renamed" };
    },
  };
}

/** The standard node promotion operations. */
export const nodeAtomicPromotionOps = createNodeAtomicPromotionOps();
