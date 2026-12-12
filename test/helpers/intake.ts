/**
 * Test-only intake sources and stub adapters.
 */
import type {
  Diagnostic,
  IRDocument,
} from "../../src/contracts/index.js";
import type {
  IntakeAdapter,
  IntakeProposal,
  IntakeSource,
} from "../../src/adapters/intake/index.js";

export function fileSource(
  name: string,
  text: string,
  mediaType = "text/plain",
): IntakeSource {
  return {
    kind: "file",
    name,
    mediaType,
    bytes: new TextEncoder().encode(text),
  };
}

export function directorySource(files: Record<string, string>): IntakeSource {
  const entries = Object.entries(files);
  return {
    kind: "directory",
    list: async () => entries.map(([path]) => path),
    read: async (path) => {
      const found = entries.find(([entry]) => entry === path);
      if (!found) throw new Error(`Missing bundle path: ${path}`);
      return new TextEncoder().encode(found[1]);
    },
  };
}

export function emptyDocument(name = "doc"): IRDocument {
  return { version: "stub", name, variables: [], frames: [] };
}

export function stubAdapter(
  id: string,
  confidence: number | null,
  options: { throws?: boolean; diagnostics?: Diagnostic[] } = {},
): IntakeAdapter {
  return {
    id,
    formats: [],
    async detect() {
      if (options.throws) throw new Error(`detect failed for ${id}`);
      return confidence === null
        ? null
        : { confidence, reason: `stub ${id}` };
    },
    async import(): Promise<IntakeProposal> {
      return {
        adapterId: id,
        document: emptyDocument(),
        sources: [],
        inferences: [],
        diagnostics: options.diagnostics ?? [],
      };
    },
  };
}
