import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveBaseURL } from "./args.js";
import { UsageError } from "./config.js";

/**
 * Finds the app to check without asking: reads package.json to learn the framework and its dev server's
 * default port, then looks for a server answering on this machine. `npx stillworks dev` with no flags works
 * for Next.js, Vite, Nuxt, Astro, SvelteKit, Remix, Angular, Express and friends.
 */

export interface Framework {
  /** Shown to the person, e.g. "Next.js". */
  name: string;
  /** The ports its dev server uses by default, most likely first. */
  ports: number[];
}

/** Checked in order: a meta-framework before the bundler it runs on (Nuxt before Vite, SvelteKit before Vite). */
const FRAMEWORKS: Array<{ name: string; packages: string[]; ports: number[] }> = [
  { name: "Next.js", packages: ["next"], ports: [3000, 3001] },
  { name: "Nuxt", packages: ["nuxt", "nuxt3"], ports: [3000] },
  { name: "Remix", packages: ["@remix-run/dev"], ports: [5173, 3000] },
  { name: "React Router", packages: ["@react-router/dev"], ports: [5173] },
  { name: "SvelteKit", packages: ["@sveltejs/kit"], ports: [5173] },
  { name: "SolidStart", packages: ["@solidjs/start"], ports: [3000] },
  { name: "Astro", packages: ["astro"], ports: [4321] },
  { name: "Angular", packages: ["@angular/core"], ports: [4200] },
  { name: "Gatsby", packages: ["gatsby"], ports: [8000] },
  { name: "Create React App", packages: ["react-scripts"], ports: [3000] },
  { name: "Vite", packages: ["vite"], ports: [5173] },
  { name: "NestJS", packages: ["@nestjs/core"], ports: [3000] },
  { name: "Hono", packages: ["hono"], ports: [3000, 8787] },
  { name: "Fastify", packages: ["fastify"], ports: [3000] },
  { name: "Express", packages: ["express"], ports: [3000] },
  { name: "Koa", packages: ["koa"], ports: [3000] },
];

/** Where dev servers usually are when the framework is unknown, or its default port is taken. */
const COMMON_PORTS = [3000, 5173, 4321, 8080, 4200, 8000, 3001, 5174, 8787, 5000];

type PackageJson = { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; scripts?: Record<string, string> };

export function readPackageJson(cwd: string): PackageJson | undefined {
  const file = join(cwd, "package.json");
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

export function detectFramework(pkg: PackageJson | undefined): Framework | undefined {
  if (!pkg) return undefined;
  const deps = { ...pkg.devDependencies, ...pkg.dependencies };
  const found = FRAMEWORKS.find((f) => f.packages.some((name) => name in deps));
  return found && { name: found.name, ports: found.ports };
}

/** A port written in the dev script wins (`next dev -p 4000`, `vite --port 4000`, `PORT=4000 node server.js`). */
export function scriptPort(pkg: PackageJson | undefined): number | undefined {
  const script = pkg?.scripts?.dev ?? pkg?.scripts?.start ?? "";
  const match = script.match(/(?:--port[ =]|-p\s+|\bPORT=)(\d{2,5})\b/);
  const port = match ? Number(match[1]) : NaN;
  return port > 0 && port < 65536 ? port : undefined;
}

/** The ports to try, most likely first, without repeats. */
export function candidatePorts(pkg: PackageJson | undefined, env: NodeJS.ProcessEnv = process.env): number[] {
  const fromEnv = Number(env.PORT);
  const ports = [scriptPort(pkg), Number.isInteger(fromEnv) && fromEnv > 0 ? fromEnv : undefined, ...(detectFramework(pkg)?.ports ?? []), ...COMMON_PORTS];
  return [...new Set(ports.filter((p): p is number => typeof p === "number"))];
}

/** True when something answers HTTP on the URL (any status: a 404 on / is still a running server). */
export async function answers(url: string, timeoutMs = 800): Promise<boolean> {
  try {
    const response = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
    await response.body?.cancel();
    return true;
  } catch {
    return false;
  }
}

export interface FoundApp {
  url: string;
  framework?: Framework;
}

/** The first candidate port with a server on it. All are tried at once, the most likely one wins. */
export async function findRunningApp(cwd = process.cwd(), env: NodeJS.ProcessEnv = process.env): Promise<FoundApp | undefined> {
  const pkg = readPackageJson(cwd);
  const ports = candidatePorts(pkg, env);
  const results = await Promise.all(ports.map((port) => answers(`http://localhost:${port}`)));
  const at = results.indexOf(true);
  if (at === -1) return undefined;
  return { url: `http://localhost:${ports[at]}`, framework: detectFramework(pkg) };
}

/** What to tell the person when nothing is running: the framework we saw and the command that starts it. */
export function notRunningHint(cwd = process.cwd()): string {
  const pkg = readPackageJson(cwd);
  const framework = detectFramework(pkg);
  const start = pkg?.scripts?.dev ? "npm run dev" : pkg?.scripts?.start ? "npm start" : undefined;
  const ports = candidatePorts(pkg).slice(0, 4).join(", ");
  const what = framework ? `your ${framework.name} app` : "your app";
  return `Couldn't find ${what} running on localhost (tried ports ${ports}…).${start ? ` Start it with \`${start}\`,` : " Start it,"} or pass --url.`;
}

/**
 * The URL to check: --url, then STILLWORKS_URL, then baseURL in the config, then whatever dev server is running
 * here. Says how it was found, for the first line of output.
 */
export async function resolveTarget(
  flag: string | undefined,
  config: { baseURL?: string },
  cwd = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ url: string; found?: FoundApp }> {
  if ((flag ?? env.STILLWORKS_URL ?? config.baseURL ?? "").trim()) return { url: resolveBaseURL(flag, config, env) };
  const found = await findRunningApp(cwd, env);
  if (!found) throw new UsageError(notRunningHint(cwd));
  return { url: found.url, found };
}
