/**
 * The validator registry and the neutral validators.
 *
 * A validator is a named check with a closed configuration schema. The
 * registry is where a plan's trusted validators are resolved by
 * reference, and `validateWorkspace` runs them with error isolation: one
 * validator that throws degrades its own result into a diagnostic and
 * never stops the others.
 *
 * The browser-facing validator takes its browser through an injected
 * probe, so the core has no browser dependency and a caller can supply
 * its own or refuse the check outright.
 */
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, win32 } from "node:path";
import type {
  Diagnostic,
  JsonValue,
  ValidationReference,
  ValidationReport,
} from "../contracts/index.js";

/** A validator's configuration: plain JSON data. */
export type ValidatorConfiguration = Record<string, JsonValue>;

/** A validator's configuration schema: a closed JSON Schema object. */
export type ValidatorConfigurationSchema = Record<string, JsonValue>;

/** When a validator runs. */
export type ValidationPhase = "candidate" | "workspace";

/** What a validator is given to do its check. */
export interface ValidationContext {
  root: string;
  signal?: AbortSignal;
  preview: {
    start(input: {
      root: string;
      appPath: string;
      signal?: AbortSignal;
    }): Promise<{ url: string; close(): Promise<void> }>;
  };
}

/** A named validator with its configuration contract. */
export interface ValidatorDefinition<
  TConfiguration extends ValidatorConfiguration = ValidatorConfiguration,
> {
  id: `validator:${string}/${string}`;
  configurationSchema: ValidatorConfigurationSchema;
  configuration: TConfiguration;
  phases?: readonly ValidationPhase[];
  validate(
    context: ValidationContext,
    configuration: Readonly<TConfiguration>,
  ): Promise<Diagnostic[]>;
}

/** A validator resolved for one phase, with its configuration frozen. */
export interface ResolvedValidator {
  id: `validator:${string}/${string}`;
  phases: readonly ValidationPhase[];
  run(context: ValidationContext): Promise<Diagnostic[]>;
}

/** The outcome of resolving a plan's validator references. */
export interface ValidatorResolution {
  validators: ResolvedValidator[];
  diagnostics: Diagnostic[];
}

const portablePathPattern =
  "^(?!/)(?![A-Za-z]:/)(?!.*\\\\)(?!\\.{1,2}(?:/|$))(?!.*/\\.{1,2}(?:/|$))(?!.*//)(?!.*/$).+$";

function isJson(value: unknown): value is JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJson);
  if (
    typeof value !== "object" ||
    Object.getPrototypeOf(value) !== Object.prototype
  )
    return false;
  return Object.values(value).every(isJson);
}

function frozenClone<T extends JsonValue>(value: T): T {
  const cloned = JSON.parse(JSON.stringify(value)) as T;
  const freeze = (item: JsonValue): void => {
    if (item && typeof item === "object") {
      for (const child of Array.isArray(item) ? item : Object.values(item))
        freeze(child);
      Object.freeze(item);
    }
  };
  freeze(cloned);
  return cloned;
}

function schemaIsClosed(schema: unknown): boolean {
  if (!schema || typeof schema !== "object") return true;
  if (Array.isArray(schema)) return schema.every(schemaIsClosed);
  const record = schema as Record<string, unknown>;
  if (
    (record.type === "object" || "properties" in record) &&
    record.additionalProperties !== false
  )
    return false;
  return Object.values(record).every(schemaIsClosed);
}

/**
 * The registry of validators a plan can trust.
 *
 * Registration refuses a duplicate, an unnamespaced id, an open
 * configuration schema, or configuration that does not match its schema.
 * A closed schema matters because a validator's configuration is data a
 * plan supplies, and an open one silently accepts fields the validator
 * ignores.
 */
export class ValidatorRegistry {
  readonly #validators = new Map<string, ResolvedValidator>();

  register<TConfiguration extends ValidatorConfiguration>(
    definition: ValidatorDefinition<TConfiguration>,
  ): void {
    if (
      !/^validator:[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)+$/.test(
        definition.id,
      )
    )
      throw new Error("Validator reference must be namespaced");
    if (this.#validators.has(definition.id))
      throw new Error("Validator is already registered");
    if (!schemaIsClosed(definition.configurationSchema))
      throw new Error(
        "Validator configuration schemas must set additionalProperties to false",
      );
    if (!isJson(definition.configurationSchema))
      throw new Error("Validator configuration schema must be JSON data");
    if (!isJson(definition.configuration))
      throw new Error("Validator configuration must be JSON data");
    if (!matchesSchema(definition.configurationSchema, definition.configuration))
      throw new Error("Validator configuration does not match its schema");
    const configuration = frozenClone(definition.configuration);
    const phases = [
      ...new Set(definition.phases ?? ["candidate", "workspace"]),
    ].sort() as ValidationPhase[];
    if (
      phases.length === 0 ||
      phases.some((phase) => phase !== "candidate" && phase !== "workspace")
    )
      throw new Error("Validator phases must be candidate or workspace");
    this.#validators.set(definition.id, {
      id: definition.id,
      phases: Object.freeze(phases),
      run(context) {
        return definition.validate(context, configuration);
      },
    });
  }

  /** Resolve a plan's validator references for one phase. */
  resolve(
    references: ValidationReference[],
    phase: ValidationPhase = "workspace",
  ): ValidatorResolution {
    const validators: ResolvedValidator[] = [];
    const diagnostics: Diagnostic[] = [];
    for (const reference of [...new Set(references)].sort()) {
      if (!reference.startsWith("validator:")) continue;
      const validator = this.#validators.get(reference);
      if (validator?.phases.includes(phase)) validators.push(validator);
      else if (validator) continue;
      else
        diagnostics.push({
          code: "unknown-validator",
          severity: "error",
          message: "A requested trusted validator is not registered",
          details: { reference },
        });
    }
    return { validators, diagnostics };
  }
}

/**
 * A minimal closed-schema check.
 *
 * Only the subset of JSON Schema the factory schemas use: types,
 * `required`, `properties`, `enum`, `pattern`, `minItems`, `maxItems`,
 * `uniqueItems`, `minLength`, `maxLength`.
 */
function matchesSchema(schema: JsonValue, value: unknown): boolean {
  if (!schema || typeof schema !== "object" || Array.isArray(schema))
    return true;
  const spec = schema as Record<string, JsonValue>;
  const type = spec.type;
  if (typeof type === "string") {
    const actual = Array.isArray(value) ? "array" : typeof value;
    if (value === null) {
      if (type !== "null") return false;
    } else if (type === "array" && !Array.isArray(value)) return false;
    else if (type === "object" && (typeof value !== "object" || Array.isArray(value)))
      return false;
    else if (
      type !== "array" &&
      type !== "object" &&
      type !== "null" &&
      actual !== type
    )
      return false;
    if (type === "number" && !Number.isFinite(value)) return false;
  }
  if (Array.isArray(value)) {
    const items = spec.items;
    if (items && !value.every((item) => matchesSchema(items, item)))
      return false;
    if (typeof spec.minItems === "number" && value.length < spec.minItems)
      return false;
    if (typeof spec.maxItems === "number" && value.length > spec.maxItems)
      return false;
    if (spec.uniqueItems === true && new Set(value.map((item) => JSON.stringify(item))).size !== value.length)
      return false;
    return true;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const properties = (spec.properties ?? {}) as Record<string, JsonValue>;
    for (const key of (spec.required ?? []) as string[])
      if (!(key in record)) return false;
    if (
      spec.additionalProperties === false &&
      Object.keys(record).some((key) => !(key in properties))
    )
      return false;
    for (const [key, child] of Object.entries(properties))
      if (key in record && !matchesSchema(child, record[key]))
        return false;
    return true;
  }
  if (typeof value === "string") {
    if (Array.isArray(spec.enum) && !spec.enum.includes(value)) return false;
    if (typeof spec.pattern === "string" && !new RegExp(spec.pattern).test(value))
      return false;
    if (typeof spec.minLength === "number" && value.length < spec.minLength)
      return false;
    if (typeof spec.maxLength === "number" && value.length > spec.maxLength)
      return false;
  }
  return true;
}

function stableDiagnostics(diagnostics: Diagnostic[]): Diagnostic[] {
  return [...diagnostics].sort((left, right) =>
    [left.path ?? "", left.code, left.message]
      .join("\0")
      .localeCompare([right.path ?? "", right.code, right.message].join("\0")),
  );
}

/** Run a plan's trusted validators with error isolation. */
export async function validateWorkspace(input: {
  root: string;
  references: ValidationReference[];
  registry: ValidatorRegistry;
  preview: ValidationContext["preview"];
  phase?: ValidationPhase;
  signal?: AbortSignal;
}): Promise<ValidationReport> {
  const resolved = input.registry.resolve(
    input.references,
    input.phase ?? "workspace",
  );
  const diagnostics: Diagnostic[] = [...resolved.diagnostics];
  for (const validator of resolved.validators) {
    try {
      diagnostics.push(
        ...(await validator.run({
          root: input.root,
          preview: input.preview,
          ...(input.signal ? { signal: input.signal } : {}),
        })),
      );
    } catch {
      diagnostics.push({
        code: "validator-exception",
        severity: "error",
        message: "A trusted validator failed unexpectedly",
        details: { reference: validator.id },
      });
    }
  }
  const sorted = stableDiagnostics(diagnostics);
  return {
    ok: !sorted.some(({ severity }) => severity === "error"),
    diagnostics: sorted,
  };
}

/** What a browser probe reports about one page load. */
export interface BrowserPageResult {
  errors: string[];
  computedStyles: Record<string, string>;
  ready?: boolean;
}

/** The injected browser the cold-load validator drives. */
export interface BrowserProbe {
  inspect(
    url: string,
    readySelector: string,
    expectations: ComputedStyleExpectation[],
    viewport?: { readonly width: number; readonly height: number },
  ): Promise<BrowserPageResult>;
  close(): Promise<void>;
}

/** How a caller supplies the browser to a browser-facing validator. */
export interface NeutralValidatorOptions {
  browserProbe?: () => Promise<BrowserProbe>;
}

/** One computed style a cold load must match. */
export interface ComputedStyleExpectation {
  selector: string;
  property: string;
  value: string;
}

export type ArrowTemplateConfiguration = ValidatorConfiguration & {
  appRoot: string;
  entryHtml: string;
  entryModule: string;
};

export type CssStructureConfiguration = ValidatorConfiguration & {
  sourceRoots: string[];
  selectorScope: string;
};

export type ImportBoundariesConfiguration = ValidatorConfiguration & {
  packageRoots: string[];
  denyImports: string[];
  allowImports?: string[];
};

export type BrowserColdLoadConfiguration = ValidatorConfiguration & {
  appPath: string;
  route?: string;
  readySelector: string;
  computedStyles: ComputedStyleExpectation[];
};

function portablePath(value: unknown): value is string {
  return (
    typeof value === "string" && new RegExp(portablePathPattern).test(value)
  );
}

function computedStyleExpectations(
  value: unknown,
): ComputedStyleExpectation[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is ComputedStyleExpectation =>
      !!item &&
      typeof item === "object" &&
      typeof item.selector === "string" &&
      typeof item.property === "string" &&
      typeof item.value === "string",
  );
}

async function confinedRoot(root: string): Promise<string> {
  return realpath(resolve(root));
}

async function confinedFile(root: string, path: string): Promise<string> {
  if (!portablePath(path)) throw new Error("Configured path is not portable");
  const actualRoot = await confinedRoot(root);
  const lexical = resolve(actualRoot, ...path.split("/"));
  const fromRoot = relative(actualRoot, lexical);
  if (
    fromRoot.startsWith("..") ||
    isAbsolute(fromRoot) ||
    win32.isAbsolute(fromRoot)
  )
    throw new Error("Configured path escapes root");
  const stat = await lstat(lexical);
  if (!stat.isFile() || stat.isSymbolicLink())
    throw new Error("Configured path is not a regular file");
  const actual = await realpath(lexical);
  const actualRelative = relative(actualRoot, actual);
  if (actualRelative.startsWith("..") || isAbsolute(actualRelative))
    throw new Error("Configured path escapes root");
  return actual;
}

async function sourceFiles(
  root: string,
  sourceRoots: string[],
  extensions: string[],
): Promise<Array<{ path: string; bytes: string }>> {
  const actualRoot = await confinedRoot(root);
  const files: Array<{ path: string; bytes: string }> = [];
  const ignoredDirectories = new Set([
    ".arrow-sandbox",
    ".git",
    "coverage",
    "dist",
    "node_modules",
    "test-results",
  ]);
  async function visit(portable: string): Promise<void> {
    if (!portablePath(portable))
      throw new Error("Configured source root is not portable");
    const absolute = join(actualRoot, ...portable.split("/"));
    const stat = await lstat(absolute);
    if (stat.isSymbolicLink())
      throw new Error("Validator source trees may not contain symlinks");
    if (stat.isDirectory()) {
      for (const entry of (await readdir(absolute)).sort()) {
        if (ignoredDirectories.has(entry)) continue;
        await visit(`${portable}/${entry}`);
      }
    } else if (
      stat.isFile() &&
      extensions.some((extension) => portable.endsWith(extension))
    ) {
      files.push({ path: portable, bytes: await readFile(absolute, "utf8") });
    }
  }
  for (const sourceRoot of [...sourceRoots].sort()) await visit(sourceRoot);
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

const pathSchema = { type: "string", pattern: portablePathPattern } as const;
const sourceRootsSchema = {
  type: "array",
  minItems: 1,
  maxItems: 64,
  uniqueItems: true,
  items: pathSchema,
} as const;

function configurationSchema(reference: string): Record<string, unknown> {
  const schemas: Record<string, Record<string, unknown>> = {
    "validator:arrow-tooling/arrow-template": {
      type: "object",
      additionalProperties: false,
      required: ["appRoot", "entryHtml", "entryModule"],
      properties: {
        appRoot: pathSchema,
        entryHtml: pathSchema,
        entryModule: pathSchema,
      },
    },
    "validator:arrow-tooling/orphaned-css": {
      type: "object",
      additionalProperties: false,
      required: ["sourceRoots", "selectorScope"],
      properties: {
        sourceRoots: sourceRootsSchema,
        selectorScope: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
    "validator:arrow-tooling/selector-scope": {
      type: "object",
      additionalProperties: false,
      required: ["sourceRoots", "selectorScope"],
      properties: {
        sourceRoots: sourceRootsSchema,
        selectorScope: { type: "string", minLength: 1, maxLength: 128 },
      },
    },
    "validator:arrow-tooling/import-boundaries": {
      type: "object",
      additionalProperties: false,
      required: ["packageRoots", "denyImports"],
      properties: {
        packageRoots: sourceRootsSchema,
        denyImports: {
          type: "array",
          minItems: 1,
          maxItems: 64,
          uniqueItems: true,
          items: { type: "string", minLength: 1, maxLength: 256 },
        },
        allowImports: {
          type: "array",
          maxItems: 64,
          uniqueItems: true,
          items: { type: "string", minLength: 1, maxLength: 256 },
        },
      },
    },
    "validator:arrow-tooling/browser-cold-load": {
      type: "object",
      additionalProperties: false,
      required: ["appPath", "readySelector", "computedStyles"],
      properties: {
        appPath: pathSchema,
        route: { type: "string", pattern: "^/(?!/)", maxLength: 512 },
        readySelector: { type: "string", minLength: 1, maxLength: 256 },
        computedStyles: {
          type: "array",
          maxItems: 32,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["selector", "property", "value"],
            properties: {
              selector: { type: "string", minLength: 1, maxLength: 256 },
              property: {
                type: "string",
                pattern: "^[a-z][a-z-]*$",
                maxLength: 64,
              },
              value: { type: "string", maxLength: 256 },
            },
          },
        },
      },
    },
  };
  const schema = schemas[reference];
  if (!schema) throw new Error("Unknown neutral validator reference");
  return schema;
}

function neutralValidation(
  reference: string,
  configuration: ValidatorConfiguration,
  options: NeutralValidatorOptions,
): (context: ValidationContext) => Promise<Diagnostic[]> {
  return async ({ root, signal, preview: previewService }) => {
    const diagnostics: Diagnostic[] = [];
    if (reference.endsWith("/arrow-template")) {
      const appRoot = String(configuration.appRoot);
      const htmlPath = `${appRoot}/${String(configuration.entryHtml)}`;
      const modulePath = `${appRoot}/${String(configuration.entryModule)}`;
      const html = await readFile(await confinedFile(root, htmlPath), "utf8");
      await confinedFile(root, modulePath);
      const moduleReference = String(configuration.entryModule);
      const expectedSource = new RegExp(
        `\\bsrc=["'](?:\\./)?${moduleReference.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`,
      );
      const hasModuleEntry = [...html.matchAll(/<script\b[^>]*>/gi)].some(
        ([tag]) =>
          /\btype=["']module["']/.test(tag) && expectedSource.test(tag),
      );
      if (!hasModuleEntry)
        diagnostics.push(
          diagnostic(
            "invalid-module-script",
            "Arrow app entry HTML must load its entry module with type=module",
            htmlPath,
          ),
        );
    } else if (reference.endsWith("/orphaned-css")) {
      const files = await sourceFiles(
        root,
        configuration.sourceRoots as string[],
        [".css", ".ts", ".tsx", ".js", ".jsx"],
      );
      const imported = new Set<string>();
      for (const file of files.filter(({ path }) => !path.endsWith(".css"))) {
        for (const match of file.bytes.matchAll(
          /(?:import|from)\s*(?:\([^)]*\)|["']([^"']+\.css)["'])/g,
        )) {
          const specifier = match[1];
          if (specifier)
            imported.add(resolve(join(root, file.path, ".."), specifier));
        }
      }
      for (const file of files.filter(({ path }) => path.endsWith(".css")))
        if (!imported.has(resolve(root, file.path)))
          diagnostics.push(
            diagnostic(
              "orphaned-css",
              "Stylesheet is not imported by a source module",
              file.path,
            ),
          );
    } else if (reference.endsWith("/selector-scope")) {
      const scope = String(configuration.selectorScope);
      for (const file of await sourceFiles(
        root,
        configuration.sourceRoots as string[],
        [".css"],
      )) {
        for (const block of file.bytes.matchAll(/([^{}]+)\{/g)) {
          const header = block[1]?.trim() ?? "";
          if (!header.startsWith("@"))
            for (const selector of header.split(","))
              if (!selector.trim().includes(scope))
                diagnostics.push(
                  diagnostic(
                    "selector-outside-scope",
                    "CSS selector is outside the configured scope",
                    file.path,
                  ),
                );
        }
      }
    } else if (reference.endsWith("/import-boundaries")) {
      const forbidden = new Set(configuration.denyImports as string[]);
      const allowed = new Set(
        (configuration.allowImports as string[] | undefined) ?? [],
      );
      const matchesBoundary = (
        specifier: string,
        boundary: string,
      ): boolean => {
        if (boundary.endsWith("/*")) {
          const prefix = boundary.slice(0, -1);
          return (
            specifier.startsWith(prefix) && specifier.length > prefix.length
          );
        }
        return specifier === boundary || specifier.startsWith(`${boundary}/`);
      };
      for (const file of await sourceFiles(
        root,
        configuration.packageRoots as string[],
        [".ts", ".tsx", ".js", ".jsx"],
      )) {
        for (const match of file.bytes.matchAll(
          /(?:from\s*|import\s*(?:\([^)]*\)|))["']([^"']+)["']/g,
        ))
          if (
            match[1] &&
            [...forbidden].some((boundary) =>
              matchesBoundary(match[1] as string, boundary),
            ) &&
            ![...allowed].some((boundary) =>
              matchesBoundary(match[1] as string, boundary),
            )
          )
            diagnostics.push(
              diagnostic(
                "forbidden-import",
                "Source imports a forbidden package boundary",
                file.path,
              ),
            );
      }
    } else {
      const preview = await previewService.start({
        root,
        appPath: String(configuration.appPath),
        ...(signal ? { signal } : {}),
      });
      let browser: BrowserProbe | undefined;
      try {
        browser = await options.browserProbe?.();
        if (!browser)
          throw new Error(
            "A browser cold load requires an injected browser probe",
          );
        const expectations = computedStyleExpectations(
          configuration.computedStyles,
        );
        const route =
          typeof configuration.route === "string" ? configuration.route : "/";
        const result = await browser.inspect(
          new URL(route, preview.url).toString(),
          String(configuration.readySelector),
          expectations,
        );
        if (result.errors.length)
          diagnostics.push(
            diagnostic(
              "browser-console-error",
              "Cold load produced a browser console or page error",
              String(configuration.appPath),
            ),
          );
        if (result.ready === false)
          diagnostics.push(
            diagnostic(
              "browser-readiness-unavailable",
              "Cold load did not expose its configured readiness selector",
              String(configuration.appPath),
            ),
          );
        else
          for (const expectation of expectations)
            if (
              result.computedStyles[
                `${expectation.selector}\0${expectation.property}`
              ] !== expectation.value
            )
              diagnostics.push(
                diagnostic(
                  "computed-style-mismatch",
                  "Computed style differs from the configured expectation",
                  String(configuration.appPath),
                ),
              );
      } finally {
        await browser?.close();
        await preview.close();
      }
    }
    return stableDiagnostics(diagnostics);
  };
}

function createNeutralValidator<TConfiguration extends ValidatorConfiguration>(
  id: ValidatorDefinition<TConfiguration>["id"],
  configuration: TConfiguration,
  options: NeutralValidatorOptions = {},
  phases?: readonly ValidationPhase[],
): ValidatorDefinition<TConfiguration> {
  return {
    id,
    configurationSchema: configurationSchema(
      id,
    ) as ValidatorConfigurationSchema,
    configuration,
    ...(phases ? { phases } : {}),
    validate: neutralValidation(id, configuration, options),
  };
}

export function diagnostic(
  code: string,
  message: string,
  path?: string,
): Diagnostic {
  return { code, severity: "error", message, ...(path ? { path } : {}) };
}

/** The arrow template entry validator. */
export function createArrowTemplateValidator(
  configuration: ArrowTemplateConfiguration,
): ValidatorDefinition<ArrowTemplateConfiguration> {
  return createNeutralValidator(
    "validator:arrow-tooling/arrow-template",
    configuration,
  );
}

/** The orphaned stylesheet validator. */
export function createOrphanedCssValidator(
  configuration: CssStructureConfiguration,
): ValidatorDefinition<CssStructureConfiguration> {
  return createNeutralValidator(
    "validator:arrow-tooling/orphaned-css",
    configuration,
  );
}

/** The selector scope validator. */
export function createSelectorScopeValidator(
  configuration: CssStructureConfiguration,
): ValidatorDefinition<CssStructureConfiguration> {
  return createNeutralValidator(
    "validator:arrow-tooling/selector-scope",
    configuration,
  );
}

/** The import boundaries validator. */
export function createImportBoundariesValidator(
  configuration: ImportBoundariesConfiguration,
): ValidatorDefinition<ImportBoundariesConfiguration> {
  return createNeutralValidator(
    "validator:arrow-tooling/import-boundaries",
    configuration,
  );
}

/**
 * The browser cold-load validator.
 *
 * The browser is supplied by the caller. Without an injected probe the
 * check refuses rather than silently passing, because a cold load nobody
 * watched is not a cold load.
 */
export function createBrowserColdLoadValidator(
  configuration: BrowserColdLoadConfiguration,
  options: NeutralValidatorOptions = {},
): ValidatorDefinition<BrowserColdLoadConfiguration> {
  return createNeutralValidator(
    "validator:arrow-tooling/browser-cold-load",
    configuration,
    options,
    ["workspace"],
  );
}
