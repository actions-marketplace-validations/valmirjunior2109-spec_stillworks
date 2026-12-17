import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { isLocalURL, resolveBaseURL } from "./args.js";
import { assertPublicURL } from "./netguard.js";
import { DEFAULT_CONFIG_FILE, JOURNEYS_DIR, UsageError, isExampleConfig, journeyFiles, journeyNameFromFile, loadConfig, loadJourneyFile } from "./config.js";
import { resolveTarget } from "./detect.js";
import { writeReport } from "./report.js";
import { runJourneys, type RunResult } from "./runner.js";
import { PACKAGE_ROOT } from "./setup.js";
import { discover, pickPages, smokeConfig, splitLinks } from "./smoke.js";

/**
 * `stillworks mcp`: an MCP server, so Claude Code, Cursor and other agents can check the app themselves
 * after a change. Over stdio by default; over HTTP with `--http` (see mcp-http.ts). Two tools:
 *
 *   check_app      zero setup, read-only: the URL and the key pages linked from it
 *   run_journeys   the journeys in journeys/*.journey.ts and journeys.config.ts (signup, login, checkout…)
 *   save_journey   the agent writes a journey for the flow it just built; it's checked and run right away
 *   list_journeys  what's covered, and how each journey did last time
 *
 * With no URL, the tools find the dev server running on this machine. They return the same REPORT.md the CLI writes. stdout carries only protocol messages; logs go to stderr.
 * Nothing is sent anywhere except to the URL being checked.
 *
 * Hosted mode (`--http --hosted`, for cloud builders like Lovable, Bolt and Replit that can't run npx on your
 * machine) only offers check_app, only for public URLs, and blocks every request to a private network.
 */

export interface McpOptions {
  /** Serving strangers over the internet: check_app only, public URLs only, private networks blocked. */
  hosted?: boolean;
}

const OUT_DIR = "verify-report";

const CHECK_APP = {
    name: "check_app",
    description:
      "Open a web app in a real browser and check it still works, with zero setup. Visits the URL and up to 6 key pages linked from it " +
      "(signup, login, pricing, dashboard first) and reports pages that don't load, 'not found' screens, blank pages, uncaught JavaScript " +
      "errors and 5xx responses from the app's API, with the failed requests and their responses. Read-only: never fills forms or clicks " +
      "buttons. Use it after changing a web app, before saying the work is done. Returns a report written as instructions for fixing.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The app to check, e.g. https://my-app.vercel.app. Leave it out to check the dev server running on this machine." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Check the app in a real browser", readOnlyHint: true, openWorldHint: true },
} as const;

const RUN_JOURNEYS = {
    name: "run_journeys",
    description:
      "Run the project's user journeys (journeys/*.journey.ts and journeys.config.ts: signup, login, checkout…) in a real browser and " +
      "report which step failed, with console errors, failed requests and the server's response. Use after changing a flow those " +
      "journeys cover, before saying the work is done. If there are no journeys yet, write one with save_journey.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The app to check. Leave it out to use the config's baseURL or the dev server running on this machine." },
        config: { type: "string", description: `Config file, default ${DEFAULT_CONFIG_FILE}.` },
        journeys: { type: "array", items: { type: "string" }, description: "Only run these journeys, by name." },
      },
      additionalProperties: false,
    },
    annotations: { title: "Run the app's user journeys", readOnlyHint: false, openWorldHint: true },
} as const;

const JOURNEY_EXAMPLE = `import { defineJourney } from "stillworks";

export default defineJourney({
  steps: [
    { name: "Open the signup page", run: ({ page }) => page.goto("/signup") },
    {
      name: "Fill in the form",
      run: async ({ page }) => {
        await page.getByLabel("Email").fill(\`test+\${Date.now()}@example.com\`);
        await page.getByLabel("Password").fill("correct-horse-battery");
      },
    },
    { name: "Submit", run: ({ page }) => page.getByRole("button", { name: /sign up/i }).click() },
    { name: "See the welcome screen", run: ({ page }) => page.getByText(/welcome/i).first().waitFor() },
  ],
});`;

const SAVE_JOURNEY = {
  name: "save_journey",
  description:
    "Save a user journey (a flow a real user goes through, like signup, login, checkout or 'create a project') as " +
    `${JOURNEYS_DIR}/<name>.journey.ts, check it loads, and run it right away in a real browser against the app. ` +
    "Call it after you build or change a user-facing flow, so it's checked on every later change. Each step is a name a person " +
    "would understand plus plain Playwright code using { page, context, baseURL }; prefer getByRole/getByLabel/getByText, use " +
    "relative paths in page.goto, end with a step that waits for the visible result, and use fresh data (e.g. Date.now() in an email) " +
    "so it can run again. Never use real accounts or real payments. If it fails, either the app is broken or a step doesn't match " +
    "the page: read the report, fix the app or the journey, and save it again. Example source:\n\n" + JOURNEY_EXAMPLE,
  inputSchema: {
    type: "object",
    properties: {
      name: { type: "string", description: "Short kebab-case name, used as the file name: signup, login, create-project." },
      source: { type: "string", description: "The whole TypeScript file: import { defineJourney } from \"stillworks\" and export default defineJourney({ steps: [...] })." },
      url: { type: "string", description: "The app to run it against. Leave it out to use the dev server running on this machine." },
    },
    required: ["name", "source"],
    additionalProperties: false,
  },
  annotations: { title: "Save and run a user journey", readOnlyHint: false, destructiveHint: false, openWorldHint: true },
} as const;

const LIST_JOURNEYS = {
  name: "list_journeys",
  description:
    "List the project's user journeys: their names, steps, the file they're in, and whether each passed or failed in the last run. " +
    "Use it to see which flows are already covered before writing a new journey with save_journey.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { title: "List the user journeys", readOnlyHint: true, openWorldHint: false },
} as const;

const HOSTED_CHECK_APP = {
  ...CHECK_APP,
  description:
    CHECK_APP.description +
    " This server runs in the cloud: pass the app's public URL (its deployed or preview address, e.g. https://my-app.lovable.app), not localhost.",
  inputSchema: {
    ...CHECK_APP.inputSchema,
    properties: { url: { type: "string", description: "The app's public URL, e.g. https://my-app.lovable.app or https://my-app.vercel.app" } },
    required: ["url"],
  },
};

export function toolsFor(options: McpOptions) {
  return options.hosted ? [HOSTED_CHECK_APP] : [CHECK_APP, RUN_JOURNEYS, SAVE_JOURNEY, LIST_JOURNEYS];
}

export interface Request {
  jsonrpc: "2.0";
  id?: number | string | null;
  method: string;
  params?: Record<string, unknown>;
}

function send(message: unknown) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

export function version(): string {
  return JSON.parse(readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8")).version;
}

async function reachable(url: string, hosted = false) {
  try {
    await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new UsageError(hosted ? `Couldn't reach ${url}. Is it deployed and public?` : `Couldn't reach ${url}. Is the app running? Start it, or pass the deployed URL.`);
  }
}

function summary(result: RunResult, noun: "page" | "journey"): string {
  const failed = result.journeys.filter((j) => j.status === "failed");
  if (noun === "page") {
    const { pages, links } = splitLinks(result.journeys);
    if (links) {
      const broken = pages.filter((j) => j.status === "failed").length;
      const total = `${pages.length} page${pages.length === 1 ? "" : "s"}`;
      if (!failed.length) return `stillworks: all ${total} and ${links.name} passed.`;
      const parts = [broken ? `${broken} of ${total} failed` : "", links.status === "failed" ? "some links lead to a page that doesn't work" : ""].filter(Boolean);
      return `stillworks: ${parts.join(", and ")} (${failed.map((j) => j.name).join(", ")}). Read the report below and fix the root cause.`;
    }
  }
  const ran = result.journeys.filter((j) => j.status !== "skipped").length;
  const plural = (n: number) => `${n} ${noun}${n === 1 ? "" : "s"}`;
  return failed.length
    ? `stillworks: ${failed.length} of ${plural(ran)} failed (${failed.map((j) => j.name).join(", ")}). Read the report below and fix the root cause.`
    : `stillworks: all ${plural(ran)} passed.`;
}

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** The screenshots of failed pages, at most `max`: the hosted server deletes its files, so the agent gets the pictures. */
function failureShots(result: RunResult, max = 3): Content[] {
  const shots: Content[] = [];
  for (const journey of result.journeys) {
    if (journey.status !== "failed" || shots.length >= max) continue;
    const shot = [...journey.steps].reverse().find((s) => s.screenshot)?.screenshot;
    if (!shot) continue;
    try {
      shots.push({ type: "image", data: readFileSync(shot).toString("base64"), mimeType: "image/png" });
    } catch {
      // no screenshot on disk: the text report still says what failed
    }
  }
  return shots;
}

async function checkApp(args: Record<string, unknown>, options: McpOptions): Promise<Content[]> {
  const hosted = Boolean(options.hosted);
  const given = typeof args.url === "string" && args.url.trim() ? args.url : undefined;
  if (hosted && !given) throw new UsageError("Pass the app's public URL, e.g. https://my-app.lovable.app.");
  const { url, found } = hosted ? { url: resolveBaseURL(given, {}), found: undefined } : await resolveTarget(given, {});
  if (hosted) await assertPublicURL(url);
  if (!found) await reachable(url, hosted);
  const { finalURL, links } = await discover(url, { blockPrivateNetwork: hosted });
  // a redirect can point somewhere else: the page we ended on must be public too
  if (hosted) await assertPublicURL(finalURL.href);
  const startPath = `${finalURL.pathname}${finalURL.search}` || "/";
  const config = smokeConfig(startPath, pickPages(links, finalURL));
  // hosted: every call gets its own folder, removed afterwards (nothing from one app is kept, or seen by the next)
  const outDir = hosted ? mkdtempSync(join(tmpdir(), "stillworks-")) : OUT_DIR;
  try {
    const result = await runJourneys(config, { baseURL: finalURL.origin, outDir, blockPrivateNetwork: hosted });
    const paths = writeReport(result, outDir, { rerun: `the check_app tool with url ${url}`, badge: false });
    let report = readFileSync(paths.markdown, "utf8");
    if (!hosted) return [{ type: "text", text: `${summary(result, "page")}\n\n${report}` }];
    // the files are about to be deleted: the screenshots travel as images instead of paths
    report = report.replace(/^Screenshot: .*\n?/gm, "");
    return [{ type: "text", text: `${summary(result, "page")} Screenshots of the failed pages are attached.\n\n${report}` }, ...failureShots(result)];
  } finally {
    if (hosted) rmSync(outDir, { recursive: true, force: true });
  }
}

async function runConfigured(args: Record<string, unknown>): Promise<string> {
  const file = typeof args.config === "string" && args.config.trim() ? args.config : DEFAULT_CONFIG_FILE;
  const { config, path } = await loadConfig(file);
  const { url, found } = await resolveTarget(typeof args.url === "string" ? args.url : undefined, config);
  const template = readFileSync(join(PACKAGE_ROOT, "templates", "journeys.config.ts"), "utf8");
  if (path && !isLocalURL(url) && isExampleConfig(readFileSync(path, "utf8"), template)) {
    throw new UsageError(`${file} still has the example journeys, which create accounts and submit forms. Change them to match the app first.`);
  }
  if (!found) await reachable(url);
  const only = Array.isArray(args.journeys) ? args.journeys.filter((j): j is string => typeof j === "string") : undefined;
  const result = await runJourneys(config, { baseURL: url, outDir: OUT_DIR, only });
  const paths = writeReport(result, OUT_DIR, { rerun: "the run_journeys tool", badge: false });
  return `${summary(result, "journey")}\n\n${readFileSync(paths.markdown, "utf8")}`;
}

export const JOURNEY_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

/**
 * save_journey: write the file, make sure it loads (and its name is free), then run it. A file that doesn't
 * load is put back the way it was, so a bad save never breaks the journeys that already work.
 */
export async function saveJourney(args: Record<string, unknown>): Promise<{ text: string; isError?: boolean }> {
  const name = typeof args.name === "string" ? args.name.trim() : "";
  const source = typeof args.source === "string" ? args.source : "";
  if (!JOURNEY_NAME.test(name)) throw new UsageError(`"${name}" isn't a valid journey name: use lowercase letters, digits and dashes, like signup or create-project.`);
  if (!source.trim()) throw new UsageError("Pass the journey's source: a file that does `export default defineJourney({ steps: [...] })`.");

  const relPath = `${JOURNEYS_DIR}/${name}.journey.ts`;
  const file = join(process.cwd(), relPath);
  const previous = existsSync(file) ? readFileSync(file, "utf8") : undefined;
  mkdirSync(join(process.cwd(), JOURNEYS_DIR), { recursive: true });
  writeFileSync(file, source.endsWith("\n") ? source : `${source}\n`);

  let journeyName: string;
  let config;
  try {
    journeyName = (await loadJourneyFile(file)).name;
    ({ config } = await loadConfig());
  } catch (error) {
    if (previous === undefined) rmSync(file, { force: true });
    else writeFileSync(file, previous);
    const kept = previous === undefined ? "Nothing was saved." : `${relPath} was left as it was.`;
    return { text: `stillworks: ${(error as Error).message} ${kept} Fix the source and call save_journey again.\n\nThe file should look like:\n\n${JOURNEY_EXAMPLE}`, isError: true };
  }

  const saved = `stillworks: saved ${relPath} (journey "${journeyName}", ${config.journeys.find((j) => j.name === journeyName)?.steps.length ?? 0} steps).`;
  let target;
  try {
    target = await resolveTarget(typeof args.url === "string" ? args.url : undefined, config);
    if (!target.found) await reachable(target.url);
  } catch (error) {
    return { text: `${saved} It wasn't run: ${(error as Error).message} It will run with run_journeys, \`npx stillworks dev\` or the hook once the app is up.` };
  }
  const result = await runJourneys(config, { baseURL: target.url, outDir: OUT_DIR, only: [journeyName] });
  const paths = writeReport(result, OUT_DIR, { rerun: `the save_journey tool (or run_journeys with journeys ["${journeyName}"])`, badge: false });
  const passed = result.journeys.every((j) => j.status !== "failed");
  const verdict = passed
    ? `It passed against ${target.url}. From now on it runs with every check, so this flow can't break silently.`
    : `It failed against ${target.url}: either the app is broken or a step doesn't match the page (check the selector against the screenshot). Fix whichever is wrong, then save it again or call run_journeys.`;
  return { text: `${saved} ${verdict}\n\n${readFileSync(paths.markdown, "utf8")}` };
}

/** list_journeys: every journey, where it lives, its steps and how it did in the last run (verify-report/report.json). */
export async function listJourneys(): Promise<string> {
  let loaded;
  try {
    loaded = await loadConfig();
  } catch (error) {
    if (!journeyFiles().length && !existsSync(DEFAULT_CONFIG_FILE)) {
      return `stillworks: no journeys yet. Write one for each flow users can't live without (signup, login, checkout, the app's main action) with save_journey.`;
    }
    throw error;
  }
  const last = new Map<string, string>();
  try {
    const report = JSON.parse(readFileSync(join(OUT_DIR, "report.json"), "utf8")) as RunResult;
    for (const j of report.journeys) last.set(j.name, `${j.status} (${report.startedAt})`);
  } catch {
    // never run yet
  }
  const fromFile = new Map(loaded.files.map((f) => [journeyNameFromFile(f), `${JOURNEYS_DIR}/${f.split(/[\\/]/).pop()}`]));
  const lines = loaded.config.journeys.map((j) => {
    const where = fromFile.get(j.name) ?? DEFAULT_CONFIG_FILE;
    const status = j.skip ? "skipped" : last.get(j.name) ?? "not run yet";
    return `- ${j.name} (${where}) · last run: ${status}\n  ${j.steps.map((step, i) => `${i + 1}. ${step.name}`).join(" · ")}`;
  });
  return `stillworks: ${lines.length} ${lines.length === 1 ? "journey" : "journeys"}\n\n${lines.join("\n")}`;
}

const INSTRUCTIONS = {
  local:
    "stillworks is the verification loop for this web app. After changing it, call run_journeys (or check_app when there are no journeys yet) " +
    "before saying the work is done, and fix what the report says. When you build or change a user-facing flow, save a journey for it with " +
    "save_journey so it's checked on every later change. URLs are optional: the tools find the dev server running on this machine.",
  hosted: "After changing a web app and publishing it, call check_app with its public URL before saying the work is done, and fix what the report says.",
};

/**
 * One JSON-RPC message in, its response out (undefined for notifications). Shared by the stdio and HTTP
 * transports, so both speak exactly the same protocol.
 */
export async function handleMessage(request: Request, options: McpOptions = {}): Promise<unknown | undefined> {
  const { id, method, params = {} } = request;
  const hasId = id !== undefined && id !== null;
  const reply = (result: unknown) => (hasId ? { jsonrpc: "2.0", id, result } : undefined);
  const fail = (code: number, message: string) => (hasId ? { jsonrpc: "2.0", id, error: { code, message } } : undefined);

  if (typeof method !== "string") return fail(-32600, "Invalid request");
  switch (method) {
    case "initialize":
      return reply({
        protocolVersion: typeof params.protocolVersion === "string" ? params.protocolVersion : "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "stillworks", title: "stillworks", version: version() },
        instructions: options.hosted ? INSTRUCTIONS.hosted : INSTRUCTIONS.local,
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: toolsFor(options) });
    case "tools/call": {
      const name = params.name;
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      const known = toolsFor(options).some((tool) => tool.name === name);
      if (!known) return fail(-32602, `Unknown tool: ${String(name)}`);
      try {
        if (name === "save_journey") {
          const { text, isError } = await saveJourney(args);
          return reply({ content: [{ type: "text", text }], ...(isError ? { isError } : {}) });
        }
        const content =
          name === "check_app"
            ? await checkApp(args, options)
            : [{ type: "text", text: name === "list_journeys" ? await listJourneys() : await runConfigured(args) }];
        return reply({ content });
      } catch (error) {
        // a setup problem (app not running, no config) is a tool error the agent can act on, not a protocol error
        return reply({ content: [{ type: "text", text: `stillworks: ${(error as Error).message}` }], isError: true });
      }
    }
    default:
      if (method.startsWith("notifications/")) return undefined;
      return fail(-32601, `Method not found: ${method}`);
  }
}

export async function serveMcp(): Promise<number> {
  // stdout is the protocol: anything else printed there would corrupt it
  console.log = (...args: unknown[]) => console.error(...args);
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let queue = Promise.resolve();
  for await (const line of lines) {
    if (!line.trim()) continue;
    let request: Request;
    try {
      request = JSON.parse(line);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      continue;
    }
    // one tool call at a time: each one starts a browser
    queue = queue
      .then(async () => {
        const response = await handleMessage(request);
        if (response) send(response);
      })
      .catch((error) => console.error("stillworks mcp:", error));
  }
  await queue;
  return 0;
}
