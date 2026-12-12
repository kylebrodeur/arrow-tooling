/**
 * The handoff bundle source adapter.
 *
 * A handoff is a directory or a ZIP of loose design outputs: a manifest,
 * stylesheets, preview cards, assets and notes. The adapter normalizes
 * what it recognizes and PRESERVES everything it does not, because a
 * handoff that silently drops files is a handoff nobody can audit. The
 * archive itself is untrusted input, so it is read through the confined
 * ZIP reader with hard limits.
 */
import { posix } from "node:path";
import type { Diagnostic } from "../../contracts/index.js";
import {
  decoder,
  diagnostic,
  emptyDocument,
  inference,
  preserve,
  variable,
} from "./common.js";
import { parseVariables } from "./css-vars.js";
import { inspectStaticHtml } from "./html.js";
import type { IntakeAdapter, IntakeSource, PreservedSource } from "./types.js";
import { readZip, validatePath } from "./zip.js";

function sourceId(path: string): string {
  return path
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function manifestTargets(value: unknown): {
  paths: string[];
  emptyComponents: boolean;
} {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return { paths: [], emptyComponents: false };
  const manifest = value as Record<string, unknown>;
  const paths: string[] = [];
  for (const key of ["homepage", "home", "index"])
    if (typeof manifest[key] === "string") paths.push(manifest[key] as string);
  for (const key of ["components", "cards", "assets", "files", "tokens"]) {
    const entries = manifest[key];
    if (Array.isArray(entries))
      for (const entry of entries) {
        if (typeof entry === "string") paths.push(entry);
        else if (entry && typeof entry === "object") {
          const candidate = (entry as Record<string, unknown>).path;
          if (typeof candidate === "string") paths.push(candidate);
        }
      }
  }
  return {
    paths,
    emptyComponents:
      Array.isArray(manifest.components) && manifest.components.length === 0,
  };
}

async function readBundle(
  source: IntakeSource,
): Promise<Map<string, Uint8Array>> {
  if (source.kind === "directory") {
    const files = new Map<string, Uint8Array>();
    for (const original of (await source.list()).sort()) {
      const path = validatePath(original);
      if (files.has(path)) throw new Error(`Duplicate bundle path: ${path}`);
      files.set(path, await source.read(path));
    }
    return files;
  }
  if (!/\.zip$/i.test(source.name) && source.mediaType !== "application/zip")
    throw new TypeError("Handoff intake requires a directory or ZIP file");
  return readZip(source.bytes);
}

function normalizeHandoff(
  files: Map<string, Uint8Array>,
  systemId: string,
): {
  document: ReturnType<typeof emptyDocument>;
  sources: PreservedSource[];
  diagnostics: Diagnostic[];
} {
  const sources = [...files]
    .map(([path, bytes]) => preserve(path, bytes))
    .sort((a, b) => a.name.localeCompare(b.name));
  const byName = new Map(sources.map((source) => [source.name, source]));
  const document = emptyDocument(systemId);
  const diagnostics: Diagnostic[] = [];

  const narratives = sources.filter(({ name }) =>
    /(?:^|\/)(?:readme|skill)\.md$/i.test(name),
  );
  document.notes = narratives
    .map((source) => decoder.decode(source.bytes).trim())
    .filter(Boolean)
    .join("\n\n");

  for (const css of sources.filter(({ name }) => /\.css$/i.test(name))) {
    const parsed = parseVariables(decoder.decode(css.bytes));
    document.variables.push(
      ...parsed.tokens.map(({ name, value }) =>
        variable({ name: name.replaceAll("-", "."), value }),
      ),
    );
    if (parsed.nestedVariable)
      diagnostics.push(
        diagnostic(
          "warning",
          "css-vars/unsupported-nested-rule",
          "Nested CSS custom properties were preserved but not normalized",
          css.name,
        ),
      );
  }
  document.variables.sort((a, b) => a.name.localeCompare(b.name));

  const manifest = sources.find(({ name }) =>
    /(?:^|\/)_ds_manifest\.json$/i.test(name),
  );
  if (manifest) {
    try {
      const parsed: unknown = JSON.parse(decoder.decode(manifest.bytes));
      const targets = manifestTargets(parsed);
      if (targets.emptyComponents)
        diagnostics.push(
          diagnostic(
            "warning",
            "handoff/empty-component-bundle",
            "Handoff manifest contains an empty component bundle",
            manifest.name,
          ),
        );
      const base = posix.dirname(manifest.name);
      for (const target of targets.paths) {
        const path = validatePath(
          base === "." ? target : posix.join(base, target),
        );
        if (!byName.has(path))
          diagnostics.push(
            diagnostic(
              "warning",
              "handoff/missing-manifest-target",
              `Manifest target is missing: ${target}`,
              path,
            ),
          );
      }
    } catch (error) {
      diagnostics.push(
        diagnostic(
          "error",
          "handoff/invalid-manifest",
          `Handoff manifest could not be parsed: ${error instanceof Error ? error.message : String(error)}`,
          manifest.name,
        ),
      );
    }
  }

  let validCards = 0;
  for (const source of sources.filter(({ name }) =>
    /(?:^|\/)(?:cards?|components?|previews?)\/.*\.html?$/i.test(name),
  )) {
    const inspected = inspectStaticHtml(source);
    if (inspected.frame) {
      const frame = inspected.frame;
      if (!document.frames.some(({ id }) => id === frame.id))
        document.frames.push(frame);
      validCards += 1;
    } else {
      diagnostics.push(
        diagnostic(
          "warning",
          "handoff/invalid-card",
          `Handoff card ${source.name} was preserved but not normalized`,
          source.name,
        ),
        ...inspected.diagnostics,
      );
    }
  }
  diagnostics.push(
    diagnostic(
      "info",
      "handoff/valid-card-summary",
      `Found ${validCards} valid handoff card files`,
      undefined,
      { count: validCards },
    ),
  );
  return { document, sources, diagnostics };
}

/** The handoff bundle source adapter. */
export const handoffBundleAdapter: IntakeAdapter = {
  id: "handoff-bundle",
  formats: ["handoff directory", "handoff ZIP"],
  async detect(source) {
    if (source.kind === "directory") {
      const paths = await source.list();
      return paths.some((path) => /_ds_manifest\.json$/i.test(path))
        ? { confidence: 1, reason: "Directory contains a handoff manifest" }
        : {
            confidence: 0.6,
            reason: "Directory can be inspected as a handoff bundle",
          };
    }
    return /\.zip$/i.test(source.name) || source.mediaType === "application/zip"
      ? { confidence: 1, reason: "ZIP archive can contain a handoff bundle" }
      : null;
  },
  async import(source, options) {
    const normalized = normalizeHandoff(
      await readBundle(source),
      options.systemId,
    );
    const firstSource = normalized.sources[0]?.id ?? "sha256:unknown";
    return {
      adapterId: "handoff-bundle",
      document: normalized.document,
      sources: normalized.sources,
      diagnostics: normalized.diagnostics,
      inferences: [
        ...normalized.document.variables.map((token) =>
          inference(
            `/tokens/${token.name}`,
            "medium",
            "Handoff CSS custom property",
            firstSource,
          ),
        ),
        ...normalized.document.frames.map((frame) =>
          inference(
            `/frames/${frame.id}`,
            "medium",
            "Recognized safe handoff preview card",
            firstSource,
          ),
        ),
      ],
    };
  },
};
