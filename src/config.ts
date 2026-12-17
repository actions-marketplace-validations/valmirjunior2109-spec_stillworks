import { existsSync, readdirSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "playwright";

export interface StepContext {
  /** The Playwright page for this journey. Every journey starts in a fresh browser context (no shared cookies). */
  page: Page;
  context: BrowserContext;
  /** The URL being checked (from --url, STILLWORKS_URL or the config). */
  baseURL: string;
}

export interface Step {
  /** Shown in the terminal and in REPORT.md. Write it the way you'd describe it to a person. */
  name: string;
  run: (ctx: StepContext) => unknown | Promise<unknown>;
}

export interface Journey {
  name: string;
  steps: Step[];
  /** Skip this journey without deleting it. */
  skip?: boolean;
}

export interface Config {
  /** Overridden by --url or STILLWORKS_URL. */
  baseURL?: string;
  journeys: Journey[];
  /** Max time for each Playwright action or wait, in ms. Default 10000. */
  timeout?: number;
  /** Fail a journey when the page logs a console error or throws, even if every step passed. Default false. */
  failOnConsoleErrors?: boolean;
  /** Console errors to ignore (substring or RegExp). */
  ignoreConsole?: Array<string | RegExp>;
  /** Request URLs to ignore when collecting failed requests (substring or RegExp). */
  ignoreRequests?: Array<string | RegExp>;
  /** Headers sent only to your app's own origin, e.g. a Vercel protection bypass. */
  headers?: Record<string, string>;
  viewport?: { width: number; height: number };
}

/** Gives you types and autocomplete in journeys.config.ts. It returns the config unchanged. */
export const defineConfig = (config: Config): Config => config;

/**
 * One journey per file: `journeys/signup.journey.ts` with `export default defineJourney({ steps: [...] })`.
 * The name defaults to the file name. Easy for a coding agent to add next to the feature it just built.
 */
export const defineJourney = (journey: Omit<Journey, "name"> & { name?: string }): Journey => journey as Journey;

/**
 * Reads an environment variable, e.g. a test account's password, with a fallback.
 * Works in journeys.config.ts without Node's type definitions installed.
 */
export const env = (name: string, fallback = ""): string => process.env[name] ?? fallback;

/** A problem with how stillworks was called or configured (exit code 2), not a broken journey. */
export class UsageError extends Error {}

export const DEFAULT_CONFIG_FILE = "journeys.config.ts";

/** Where one-journey-per-file journeys live. */
export const JOURNEYS_DIR = "journeys";

const JOURNEY_FILE = /\.journey\.(ts|mts|js|mjs)$/;

/** `journeys/*.journey.ts` (and .js/.mjs/.mts), sorted, as absolute paths. */
export function journeyFiles(dir = JOURNEYS_DIR): string[] {
  const root = resolve(dir);
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((name) => JOURNEY_FILE.test(name))
    .sort()
    .map((name) => join(root, name));
}

/** The name a journey file gets when it doesn't set one: `checkout-flow.journey.ts` is "checkout-flow". */
export const journeyNameFromFile = (file: string) => basename(file).replace(JOURNEY_FILE, "");

/** True when there is anything to run: a config file or at least one journey file. */
export const hasJourneys = (configFile = DEFAULT_CONFIG_FILE, dir = JOURNEYS_DIR) =>
  existsSync(resolve(configFile)) || journeyFiles(dir).length > 0;

/**
 * True when a config is still the example from `init` (only baseURL may differ). Those journeys sign up, log in
 * and pay, so they must not run against someone else's site.
 */
export function isExampleConfig(source: string, template: string): boolean {
  const normalize = (text: string) =>
    text.replace(/\r\n/g, "\n").replace(/baseURL:\s*(["'`])[^"'`]*\1/, 'baseURL: ""').trim();
  return normalize(source) === normalize(template);
}

export interface LoadedConfig {
  config: Config;
  /** The config file, when there is one. */
  path?: string;
  /** The journey files that were loaded, in order. */
  files: string[];
}

async function importFile(path: string, label: string): Promise<unknown> {
  const { createJiti } = await import("jiti");
  // `import { defineConfig } from "stillworks"` works even when stillworks runs through npx and isn't installed.
  const self = fileURLToPath(new URL("./index.js", import.meta.url));
  const jiti = createJiti(import.meta.url, { moduleCache: false, fsCache: false, alias: { stillworks: self } });
  try {
    return await jiti.import(path, { default: true });
  } catch (error) {
    throw new UsageError(loadErrorMessage(label, (error as Error).message));
  }
}

/** Loads one journey file and checks it, without running it. */
export async function loadJourneyFile(path: string): Promise<Journey> {
  const label = relative(process.cwd(), path) || path;
  const mod = (await importFile(path, label)) as Partial<Journey> | undefined;
  if (!mod || typeof mod !== "object" || !Array.isArray(mod.steps)) {
    throw new UsageError(`${label}: export a journey with \`export default defineJourney({ steps: [...] })\`.`);
  }
  return { ...mod, name: typeof mod.name === "string" && mod.name.trim() ? mod.name : journeyNameFromFile(path) } as Journey;
}

/**
 * Loads journeys.config.ts (if there is one) and every `journeys/*.journey.ts` file, and returns one config.
 * Either is enough: a project can have only the config, only journey files, or both.
 */
export async function loadConfig(file = DEFAULT_CONFIG_FILE, dir = JOURNEYS_DIR): Promise<LoadedConfig> {
  const path = resolve(file);
  const hasConfig = existsSync(path);
  const files = journeyFiles(dir);
  if (!hasConfig && (file !== DEFAULT_CONFIG_FILE || files.length === 0)) {
    throw new UsageError(
      file !== DEFAULT_CONFIG_FILE
        ? `Couldn't find ${file}.`
        : `No journeys yet: add ${JOURNEYS_DIR}/signup.journey.ts (or ask your agent to, with the save_journey tool), or run: npx stillworks init`,
    );
  }
  const base = hasConfig ? await importFile(path, file) : { journeys: [] };
  if (!base || typeof base !== "object") throw new UsageError(`${file}: export a config with \`export default defineConfig({ journeys: [...] })\`.`);
  const fromConfig = (base as Config).journeys;
  const fromFiles = await Promise.all(files.map(loadJourneyFile));
  const merged = { ...(base as Config), journeys: [...(Array.isArray(fromConfig) ? fromConfig : []), ...fromFiles] };
  const label = hasConfig ? (files.length ? `${file} + ${JOURNEYS_DIR}/` : file) : `${JOURNEYS_DIR}/`;
  return { config: validateConfig(merged, label), path: hasConfig ? path : undefined, files };
}

/**
 * Turns a parser error ("ParseError: C:\\: Unexpected token\n C:/…/journeys.config.ts:24:4") into something a
 * person can act on: the line, the column and the usual cause.
 */
export function loadErrorMessage(file: string, message: string): string {
  const position = message.match(/:(\d+):(\d+)\s*$/m);
  if (position && /ParseError|SyntaxError|Unexpected|Unterminated/i.test(message)) {
    const firstLine = message.split("\n")[0];
    const what = firstLine.match(/(Unexpected .*|Unterminated .*|Expected .*|Missing .*)$/i)?.[1].trim();
    return (
      `${file} has a syntax error at line ${position[1]}, column ${position[2]}${what ? ` (${what})` : ""}. ` +
      `Usually a missing or extra bracket, comma or quote on or just before that line.`
    );
  }
  return `Couldn't load ${file}: ${message}`;
}

export function validateConfig(value: unknown, file = DEFAULT_CONFIG_FILE): Config {
  const fail = (why: string): never => {
    throw new UsageError(`${file}: ${why}`);
  };
  if (!value || typeof value !== "object") fail("export a config with `export default defineConfig({ journeys: [...] })`.");
  const config = value as Config;
  if (!Array.isArray(config.journeys) || config.journeys.length === 0) fail("add at least one journey to `journeys`.");
  const seen = new Set<string>();
  config.journeys.forEach((journey, i) => {
    if (!journey || typeof journey.name !== "string" || !journey.name.trim()) fail(`journey #${i + 1} needs a \`name\`.`);
    if (seen.has(journey.name)) fail(`two journeys are called "${journey.name}". Names must be unique.`);
    seen.add(journey.name);
    if (!Array.isArray(journey.steps) || journey.steps.length === 0) fail(`journey "${journey.name}" needs at least one step.`);
    journey.steps.forEach((step, j) => {
      if (!step || typeof step.name !== "string" || typeof step.run !== "function") {
        fail(`step #${j + 1} of "${journey.name}" needs a \`name\` and a \`run\` function.`);
      }
    });
  });
  if (config.timeout !== undefined && !(Number(config.timeout) > 0)) fail("`timeout` must be a positive number of milliseconds.");
  return config;
}
