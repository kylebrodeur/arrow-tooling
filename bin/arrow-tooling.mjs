#!/usr/bin/env node
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const jitiPath = require.resolve("jiti", { paths: [process.cwd(), dirname(fileURLToPath(import.meta.url))] });
const { createJiti } = await import(jitiPath);
const jiti = createJiti(import.meta.url, { interopDefault: true });
const { materializeArtifact } = await jiti.import("../src/artifacts/port.ts");
const { createOrphanedCssValidator, validateWorkspace, ValidatorRegistry } = await jiti.import("../src/validators/index.ts");

function options(args) {
  const result = {};
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index];
    if (!key?.startsWith("--")) throw new Error(`Unknown argument: ${key ?? ""}`);
    const value = args[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${key}`);
    result[key.slice(2)] = value;
    index += 1;
  }
  return result;
}

const [command, ...rest] = process.argv.slice(2);
try {
  if (command === "materialize") {
    const args = options(rest);
    const report = await materializeArtifact({ artifactRoot: resolve(args.artifact ?? ""), destination: resolve(args.destination ?? "") });
    console.log(JSON.stringify(report));
    if (!report.ok) process.exitCode = 1;
  } else if (command === "validate") {
    const args = options(rest);
    const root = resolve(args.root ?? "");
    const configured = args.validators ? JSON.parse(await readFile(resolve(args.validators), "utf8")) : [];
    const registry = new ValidatorRegistry();
    const references = [];
    for (const entry of configured) {
      if (entry.id === "validator:arrow-tooling/orphaned-css") {
        registry.register(createOrphanedCssValidator(entry.configuration));
        references.push(entry.id);
      }
    }
    const report = await validateWorkspace({ root, references, registry, preview: { start: async () => { throw new Error("A browser preview probe is required"); } } });
    console.log(JSON.stringify(report));
    if (!report.ok) process.exitCode = 1;
  } else {
    throw new Error("Usage: arrow-tooling materialize --artifact PATH --destination PATH | validate --root PATH [--validators PATH]");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
