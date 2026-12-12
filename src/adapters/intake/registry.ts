/**
 * The intake registry.
 *
 * Detection runs every adapter and isolates a failing one, because one
 * broken detector must not blind the others. Import is disambiguated: a
 * tie between adapters is refused rather than broken by registration
 * order, so an import never depends on accident.
 */
import type { Diagnostic } from "../../contracts/index.js";
import { diagnostic } from "./common.js";
import type {
  IntakeAdapter,
  IntakeImportOptions,
  IntakeInspection,
  IntakeRegistry,
  IntakeSource,
} from "./types.js";

/** Build a registry over a set of source adapters. */
export function createIntakeRegistry(
  adapters: IntakeAdapter[],
): IntakeRegistry {
  const byId = new Map(adapters.map((adapter) => [adapter.id, adapter]));
  if (byId.size !== adapters.length)
    throw new TypeError("Intake adapter ids must be unique");

  async function inspect(source: IntakeSource): Promise<IntakeInspection> {
    const diagnostics: Diagnostic[] = [];
    const matches = [];
    for (const adapter of [...adapters].sort((a, b) =>
      a.id.localeCompare(b.id),
    )) {
      try {
        const match = await adapter.detect(source);
        if (match) matches.push({ adapterId: adapter.id, ...match });
      } catch (error) {
        diagnostics.push(
          diagnostic(
            "warning",
            "intake/adapter-detect-failed",
            `Adapter ${adapter.id} detection failed: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      }
    }
    matches.sort(
      (left, right) =>
        right.confidence - left.confidence ||
        left.adapterId.localeCompare(right.adapterId),
    );
    return { matches, diagnostics };
  }

  async function importSource(
    source: IntakeSource,
    options: IntakeImportOptions,
  ) {
    let adapter: IntakeAdapter | undefined;
    let inspection: IntakeInspection | undefined;
    if (options.adapterId) adapter = byId.get(options.adapterId);
    else {
      inspection = await inspect(source);
      const [first, second] = inspection.matches;
      if (!first) throw new Error("No intake adapter matched the source");
      if (second && second.confidence === first.confidence)
        throw new Error(
          "Multiple intake adapters tied; select an explicit adapter",
        );
      adapter = byId.get(first.adapterId);
    }
    if (!adapter) throw new Error(`Unknown intake adapter ${options.adapterId}`);
    const proposal = await adapter.import(source, {
      systemId: options.systemId,
    });
    return inspection
      ? {
          ...proposal,
          diagnostics: [...inspection.diagnostics, ...proposal.diagnostics],
        }
      : proposal;
  }

  return { inspect, import: importSource };
}
