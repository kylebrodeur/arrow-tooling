/**
 * A confined ZIP reader for handoff bundles.
 *
 * A bundle arrives as untrusted bytes, so the archive is read against its
 * central directory with hard limits: entry count, entry size, total size
 * and compression ratio. A path that is not portable is refused outright,
 * because a traversal path in an archive is an attack, not a mistake.
 */
import { inflateRawSync } from "node:zlib";
import { posix } from "node:path";

const maximumEntries = 2_000;
const maximumEntrySize = 16 * 1024 * 1024;
const maximumTotalSize = 128 * 1024 * 1024;
const maximumCompressionRatio = 1_000;

const decoder = new TextDecoder();

/** Refuse a path that is not a portable relative path. */
export function validatePath(path: string): string {
  if (
    path.length === 0 ||
    path.startsWith("/") ||
    /^[a-z]:/i.test(path) ||
    path.includes("\\") ||
    path.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
  )
    throw new Error(`Unsafe ZIP path: ${path}`);
  const normalized = posix.normalize(path);
  if (normalized !== path || normalized === "." || normalized.startsWith("../"))
    throw new Error(`Unsafe ZIP path: ${path}`);
  return normalized;
}

interface ZipEntry {
  path: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

function centralDirectory(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (
    let offset = bytes.byteLength - 22;
    offset >= Math.max(0, bytes.byteLength - 65_557);
    offset -= 1
  ) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw new Error("Invalid ZIP central directory");
  const entryCount = view.getUint16(eocd + 10, true);
  if (entryCount > maximumEntries) throw new Error("ZIP entry limit exceeded");
  let offset = view.getUint32(eocd + 16, true);
  let totalSize = 0;
  const entries: ZipEntry[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < entryCount; index += 1) {
    if (
      offset + 46 > bytes.byteLength ||
      view.getUint32(offset, true) !== 0x02014b50
    )
      throw new Error("Invalid ZIP central directory entry");
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    if ((flags & 1) !== 0) throw new Error("Encrypted ZIP entries are unsupported");
    if (uncompressedSize > maximumEntrySize)
      throw new Error("ZIP entry size limit exceeded");
    if (
      compressedSize > 0 &&
      uncompressedSize / compressedSize > maximumCompressionRatio
    )
      throw new Error("ZIP compression ratio limit exceeded");
    totalSize += uncompressedSize;
    if (totalSize > maximumTotalSize)
      throw new Error("ZIP total size limit exceeded");
    const nameStart = offset + 46;
    const path = validatePath(
      decoder.decode(bytes.subarray(nameStart, nameStart + nameLength)),
    );
    if (seen.has(path)) throw new Error(`Duplicate ZIP path: ${path}`);
    seen.add(path);
    entries.push({
      path,
      method,
      compressedSize,
      uncompressedSize,
      localOffset,
    });
    offset = nameStart + nameLength + extraLength + commentLength;
  }
  return entries;
}

function entryBytes(bytes: Uint8Array, entry: ZipEntry): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const header = entry.localOffset;
  if (header + 30 > bytes.byteLength || view.getUint32(header, true) !== 0x04034b50)
    throw new Error(`Invalid ZIP local header: ${entry.path}`);
  const nameLength = view.getUint16(header + 26, true);
  const extraLength = view.getUint16(header + 28, true);
  const start = header + 30 + nameLength + extraLength;
  const end = start + entry.compressedSize;
  if (end > bytes.byteLength) throw new Error(`Truncated ZIP entry: ${entry.path}`);
  const stored = bytes.subarray(start, end);
  if (entry.method === 0) return stored;
  if (entry.method === 8) return inflateRawSync(stored);
  throw new Error(`Unsupported ZIP compression method: ${entry.method}`);
}

/**
 * Read a ZIP archive into its entries, refusing anything unsafe.
 *
 * Directory entries are skipped. Every other entry must decompress to
 * exactly its declared size.
 */
export function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  for (const entry of centralDirectory(bytes)) {
    if (entry.path.endsWith("/")) continue;
    const data = entryBytes(bytes, entry);
    if (data.byteLength !== entry.uncompressedSize)
      throw new Error(`ZIP entry size mismatch: ${entry.path}`);
    files.set(entry.path, data);
  }
  return files;
}
