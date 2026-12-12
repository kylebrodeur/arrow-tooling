/**
 * Test-only assertion helpers over validation reports.
 */
import type { ValidationReport } from "../../src/contracts/index.js";

export function codes(report: ValidationReport): string[] {
  return report.diagnostics.map((diagnostic) => diagnostic.code);
}
