/**
 * Confined path access.
 *
 * Every read of a path declared by untrusted data goes through here. A
 * path is portable, resolved lexically inside its root, and must be a
 * regular file: a symlink is a way out of the root even when the path
 * looks contained.
 */
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, win32 } from "node:path";

/** Whether a path is a portable relative path. */
export function portable(path: string): boolean {
  return (
    path.length > 0 &&
    !path.startsWith("/") &&
    !/^[A-Za-z]:[\\/]/.test(path) &&
    !path.includes("\\") &&
    path
      .split("/")
      .every((segment) => segment && segment !== "." && segment !== "..")
  );
}

/** Whether `child` is lexically inside `parent`. */
export function contained(parent: string, child: string): boolean {
  const value = relative(parent, child);
  return (
    value !== ".." &&
    !value.startsWith(`..${"/"}`) &&
    !value.startsWith("/") &&
    !isAbsolute(value) &&
    !win32.isAbsolute(value)
  );
}

/**
 * Read a confined regular file from a root.
 *
 * The file must be a regular file and must resolve, through symlinks,
 * back to inside the root.
 */
export async function confinedFile(
  root: string,
  path: string,
): Promise<Uint8Array> {
  if (!portable(path)) throw new Error("Path is not portable");
  const actualRoot = await realpath(resolve(root));
  const destination = join(actualRoot, ...path.split("/"));
  if (!contained(actualRoot, destination))
    throw new Error(`Path escapes root: ${path}`);
  const info = await lstat(destination);
  if (!info.isFile() || info.isSymbolicLink())
    throw new Error(`Path is not a regular file: ${path}`);
  const actual = await realpath(destination);
  if (!contained(actualRoot, actual))
    throw new Error(`Path escapes root: ${path}`);
  return readFile(actual);
}

/**
 * Every regular file under a root, as portable paths, sorted.
 *
 * A symlink or any non-regular entry throws: an artifact tree is exactly
 * the files it declares and nothing else.
 */
export async function inventory(
  root: string,
  prefix = "",
): Promise<string[]> {
  const result: string[] = [];
  const directory = prefix
    ? join(root, ...prefix.split("/"))
    : root;
  for (const entry of (
    await readdir(directory, { withFileTypes: true })
  ).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink())
      throw new Error(`Tree contains a symlink: ${path}`);
    if (entry.isDirectory()) result.push(...(await inventory(root, path)));
    else if (entry.isFile()) result.push(path);
    else throw new Error(`Tree contains a non-regular entry: ${path}`);
  }
  return result.sort();
}
