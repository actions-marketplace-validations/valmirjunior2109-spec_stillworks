import { watch } from "node:fs";
import { relative, sep } from "node:path";
import { UsageError, hasJourneys, loadConfig, type Config } from "./config.js";
import { answers, findRunningApp, resolveTarget } from "./detect.js";
import { bold, dim, green, journeyLines, red } from "./output.js";
import { toReportPath, writeReport } from "./report.js";
import { runJourneys } from "./runner.js";
import { discover, pickPages, smokeConfig } from "./smoke.js";

/**
 * `stillworks dev`: the verification loop. Finds the dev server, runs the journeys, and runs them again every
 * time a file changes (yours or your agent's). When one breaks, verify-report/REPORT.md says what broke and
 * where, written for the agent to fix. With no journeys yet, it checks the app's key pages instead.
 */

export interface DevOptions {
  url?: string;
  configFile: string;
  outDir: string;
  headers: Record<string, string>;
  timeout?: number;
  channel?: string;
  headed?: boolean;
  /** Wait this long after the last change before running, so a burst of saves runs once. Default 800ms. */
  debounceMs?: number;
  /** Called after each run (tests use it). */
  onRun?: (outcome: { failed: number; ran: number }) => void;
  signal?: AbortSignal;
}

/** Folders that change all the time without meaning the app changed: builds, caches, reports. */
const IGNORED_DIRS = new Set([
  "node_modules", ".git", ".next", ".nuxt", ".output", ".svelte-kit", ".astro", ".turbo", ".vercel", ".netlify", ".cache",
  ".parcel-cache", ".vite", "dist", "build", "out", "coverage", "test-results", "playwright-report", ".angular", ".expo",
]);

/** True when a change to this file (relative to the project) should rerun the journeys. */
export function isWatchedChange(file: string, outDir = "verify-report"): boolean {
  const parts = file.split(/[\\/]/).filter(Boolean);
  if (!parts.length) return false;
  const report = outDir.split(/[\\/]/).filter((p) => p && p !== ".")[0];
  if (parts.some((p) => IGNORED_DIRS.has(p)) || parts[0] === report) return false;
  const name = parts[parts.length - 1];
  // editor temp files, lockfiles being rewritten, logs
  return !/(~|\.swp|\.swx|\.tmp|\.log|^\.#.*|^#.*#|\.DS_Store)$/.test(name) && !/^\d+$/.test(name);
}

const clock = () => new Date().toTimeString().slice(0, 8);
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((done) => {
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), done()), { once: true });
  });

export async function dev(options: DevOptions): Promise<number> {
  const { signal } = options;
  const cwd = process.cwd();
  console.log(`${bold("stillworks dev")} ${dim("· the verification loop: every change runs your journeys")}\n`);

  // 1. find the app (wait for it: people often start stillworks before the dev server)
  let url: string | undefined;
  let waitingSaid = false;
  let configError = "";
  while (!signal?.aborted) {
    let config: { baseURL?: string } = {};
    if (hasJourneys(options.configFile)) {
      try {
        config = (await loadConfig(options.configFile)).config;
      } catch (error) {
        if (!(error instanceof UsageError)) throw error;
        // shown once; the first run after a fix will pick it up
        if (configError !== error.message) console.log(`  ${red("✗")} ${error.message}`);
        configError = error.message;
      }
    }
    try {
      const target = await resolveTarget(options.url, config);
      if (target.found || (await answers(target.url, 3000))) {
        url = target.url;
        const framework = target.found?.framework;
        console.log(`  ${green("●")} ${url}${framework ? dim(` · ${framework.name}`) : ""}`);
        break;
      }
      if (!waitingSaid) console.log(dim(`  … waiting for ${target.url} to answer`));
    } catch (error) {
      if (!(error instanceof UsageError)) throw error;
      if (!waitingSaid) console.log(dim(`  … ${error.message.replace(/,? or pass --url\.$/, ".")} Waiting for it (or pass --url).`));
    }
    waitingSaid = true;
    await sleep(1500, signal);
  }
  if (signal?.aborted) return 0;

  // 2. run, and run again on every change
  let running = false;
  let pending = false;
  let saidNoJourneys = false;
  const runOnce = async () => {
    if (running) {
      pending = true;
      return;
    }
    running = true;
    try {
      do {
        pending = false;
        await runAll();
      } while (pending && !signal?.aborted);
    } finally {
      running = false;
    }
  };

  const runAll = async () => {
    try {
      if (!url || !(await answers(url, 3000))) {
        const found = options.url ? undefined : await findRunningApp(cwd);
        if (found) url = found.url;
        else {
          console.log(dim(`${clock()}  ${url ?? "the app"} isn't answering: waiting for the next change`));
          return;
        }
      }
      let config: Config;
      let noun = "journey";
      if (hasJourneys(options.configFile)) {
        config = (await loadConfig(options.configFile)).config;
      } else {
        if (!saidNoJourneys) {
          console.log(
            dim(`  no journeys yet, so this checks your key pages. Ask your agent to "save a journey for signup" (MCP: npx stillworks mcp),\n  or add journeys/<name>.journey.ts yourself.`),
          );
          saidNoJourneys = true;
        }
        const { finalURL, links } = await discover(url, { channel: options.channel, headers: options.headers, timeout: options.timeout });
        config = smokeConfig(`${finalURL.pathname}${finalURL.search}` || "/", pickPages(links, finalURL), options.timeout);
        noun = "page";
      }
      const result = await runJourneys(config, {
        baseURL: url,
        outDir: options.outDir,
        headers: options.headers,
        timeout: options.timeout,
        channel: options.channel,
        headed: options.headed,
      });
      const paths = writeReport(result, options.outDir, { rerun: "npx stillworks dev (it reruns on every change)", badge: false });
      const failedJourneys = result.journeys.filter((j) => j.status === "failed");
      const ran = result.journeys.filter((j) => j.status !== "skipped").length;
      const plural = (n: number) => `${n} ${noun}${n === 1 ? "" : "s"}`;
      const time = dim(`· ${(result.durationMs / 1000).toFixed(1)}s`);
      if (failedJourneys.length) {
        console.log(`${dim(clock())}  ${red(bold(`✗ ${failedJourneys.length} of ${plural(ran)} failed`))} ${time}`);
        const width = Math.max(...failedJourneys.map((j) => j.name.length));
        for (const journey of failedJourneys) for (const line of journeyLines(journey, width)) console.log(line);
        console.log(`          for your agent: ${bold(toReportPath(paths.markdown, cwd))}`);
      } else {
        console.log(`${dim(clock())}  ${green(`✓ ${ran === 0 ? "nothing to run" : `all ${plural(ran)} passed`}`)} ${time}`);
      }
      options.onRun?.({ failed: failedJourneys.length, ran });
    } catch (error) {
      const message = error instanceof UsageError ? error.message : (error as Error).stack ?? String(error);
      console.log(`${dim(clock())}  ${red("✗")} ${message}`);
      options.onRun?.({ failed: -1, ran: 0 });
    }
  };

  await runOnce();
  console.log(dim(`\n  watching for changes · Ctrl+C to stop\n`));

  let timer: NodeJS.Timeout | undefined;
  const watcher = watch(cwd, { recursive: true }, (_event, filename) => {
    if (!filename) return;
    const file = relative(cwd, `${cwd}${sep}${filename}`);
    if (!isWatchedChange(file, options.outDir)) return;
    clearTimeout(timer);
    timer = setTimeout(() => void runOnce(), options.debounceMs ?? 800);
  });

  await new Promise<void>((done) => {
    const stop = () => done();
    signal?.addEventListener("abort", stop, { once: true });
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  clearTimeout(timer);
  watcher.close();
  return 0;
}
