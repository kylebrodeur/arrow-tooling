/**
 * The source intake contract.
 *
 * A source adapter reads one design format into the design IR. An intake
 * source is either one file or a directory of files, so a bundle format
 * is a source like any other. An adapter preserves its inputs byte for
 * byte and reports what it inferred, with a confidence, because an intake
 * is a PROPOSAL: nothing is written anywhere until a caller accepts it.
 */
import type {
  Diagnostic,
  IRDocument,
  Sha256Integrity,
} from "../../contracts/index.js";

/** The bytes an adapter is handed. */
export type IntakeSource =
  | {
      kind: "file";
      name: string;
      mediaType: string;
      bytes: Uint8Array;
    }
  | {
      kind: "directory";
      list(): Promise<string[]>;
      read(path: string): Promise<Uint8Array>;
    };

/** An input file preserved byte for byte, with its digest. */
export interface PreservedSource {
  id: string;
  name: string;
  mediaType: string;
  bytes: Uint8Array;
  integrity: Sha256Integrity;
}

/** One mapping an adapter inferred from a source. */
export interface IntakeInference {
  path: string;
  confidence: "high" | "medium" | "low";
  reason: string;
  sourceId: string;
}

/** One adapter's detection result. */
export interface IntakeDetectionMatch {
  adapterId: string;
  confidence: number;
  reason: string;
}

/** What inspection found across every adapter. */
export interface IntakeInspection {
  matches: IntakeDetectionMatch[];
  diagnostics: Diagnostic[];
}

/** An import proposal: the IR document and everything it came from. */
export interface IntakeProposal {
  adapterId: string;
  document: IRDocument;
  sources: PreservedSource[];
  inferences: IntakeInference[];
  diagnostics: Diagnostic[];
}

/** What an import is told about its destination. */
export interface IntakeImportOptions {
  systemId: string;
  adapterId?: string;
}

/** A source adapter for one design format. */
export interface IntakeAdapter {
  id: string;
  formats: string[];
  detect(
    source: IntakeSource,
  ): Promise<Omit<IntakeDetectionMatch, "adapterId"> | null>;
  import(
    source: IntakeSource,
    options: Omit<IntakeImportOptions, "adapterId">,
  ): Promise<IntakeProposal>;
}

/** The registry: detection across adapters and disambiguated import. */
export interface IntakeRegistry {
  inspect(source: IntakeSource): Promise<IntakeInspection>;
  import(
    source: IntakeSource,
    options: IntakeImportOptions,
  ): Promise<IntakeProposal>;
}
