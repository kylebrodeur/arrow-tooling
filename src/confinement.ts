/**
 * Path confinement.
 *
 * Every read or write of a path declared by untrusted data goes through
 * here. A path is portable, confined lexically to its root, and must
 * resolve, through symlinks, back to inside the root: a symlink is a way
 * out of the root even when the path looks contained.
 */
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep, win32 } from "node:path";

/** Whether a path is a portable relative path. */
export function isPortableTarget(target: string): boolean {
  return (
    target.length > 0 &&
    !target.startsWith("/") &&
    !/^[A-Za-z]:[\\/]/.test(target) &&
    !target.includes("\\") &&
    !target.endsWith("/") &&
    !target.includes("//") &&
    target
      .split("/")
      .every((segment) => segment && segment !== "." && segment !== "..")
  );
}

/** Whether `child` is lexically inside `parent` (or is `parent`). */
export function isInside(parent: string, child: string): boolean {
  if (!isAbsolute(child) && win32.isAbsolute(child)) return false;
  const value = relative(parent, child);
  return (
    value === "" ||
    (value !== ".." &&
      !value.startsWith(`..${sep}`) &&
      !value.startsWith("/") &&
      !isAbsolute(value) &&
      !win32.isAbsolute(value))
  );
}

/** Assert that a portable target stays inside its root. */
export function assertConfinedPath(root: string, target: string): void {
  if (!isPortableTarget(target))
    throw new Error(`Path is not portable: ${target}`);
  const lexical = resolve(root, ...target.split("/"));
  if (!isInside(resolve(root), lexical))
    throw new Error(`Path escapes root: ${target}`);
}

/**
 * Resolve a confined target to its real location.
 *
 * The path is portable and lexically confined first, then every hop is
 * checked through symlinks: the double-realpath rule. A path that leaves
 * the root anywhere is refused.
 */
export async function resolveConfinedRealPath(
  root: string,
  target: string,
): Promise<string> {
  assertConfinedPath(root, target);
  const actualRoot = await realpath(resolve(root));
  const lexical = join(actualRoot, ...target.split("/"));
  if (!isInside(actualRoot, lexical))
    throw new Error(`Path escapes root: ${target}`);
  const info = await lstat(lexical);
  if (info.isSymbolicLink()) throw new Error(`Path escapes root: ${target}`);
  const actual = await realpath(lexical);
  if (!isInside(actualRoot, actual))
    throw new Error(`Path escapes root: ${target}`);
  return actual;
}
