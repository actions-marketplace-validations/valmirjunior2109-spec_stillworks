import type { BrowserContext, Page } from "playwright";
import { UsageError } from "./config.js";
import { guardContext } from "./netguard.js";
import type { Config, Journey, Step } from "./config.js";

/**
 * `stillworks check <url>`: a first check with zero setup. It opens the URL, finds the app's key pages
 * (signup, login, pricing, dashboard first), and turns each one into a read-only journey:
 *
 *   1. Open the page        the server must not answer with an error, and the page must not reload forever
 *   2. Show the page        not a "404 / not found" screen, not a blank page
 *   3. No JavaScript crash  no uncaught errors while the page loads
 *   4. No server errors     no 5xx from your own app (its pages and its API)
 *
 * The other links on the start page get a lighter look (does the link lead to a page that works?).
 *
 * It only opens pages: it never fills a form, clicks a button or follows links that look like they change
 * data (log out, delete…), so it's safe to point at any public URL. Real flows (signup, checkout) need
 * journeys: `npx stillworks init`.
 */

/** Pages checked besides the one you pass. */
export const MAX_EXTRA_PAGES = 6;
/** Links that only get a quick look, after the pages above. */
export const MAX_OTHER_LINKS = 20;
const LINK_TABS = 4;
/** No new link is opened after this long, so a slow app doesn't hold up the check. */
const LINKS_BUDGET_MS = 25_000;
/** The same page opened this many times in one visit: it reloads forever. */
const RELOAD_LIMIT = 5;

/** Links that could change something in the app: never opened. */
const UNSAFE_LINK = /log-?out|sign-?out|delete|remove|unsubscribe|cancel|destroy|reset/i;
/** The pages worth checking first. */
const KEY_LINK = /sign-?up|register|get-?started|start|log-?in|sign-?in|auth|pricing|plans?|dashboard|app|account|checkout|cart|contact|demo/i;

export interface FoundLink {
  path: string;
  text: string;
}

/**
 * The same-origin pages linked from the start page, key ones first, at most `max`. Pure, so it's testable:
 * `links` is what the page had (absolute hrefs and their text).
 */
export function pickPages(links: FoundLink[], start: URL, max = MAX_EXTRA_PAGES + MAX_OTHER_LINKS): string[] {
  const seen = new Set([pathOf(start)]);
  const picked: { path: string; key: boolean }[] = [];
  for (const link of links) {
    let url: URL;
    try {
      url = new URL(link.path, start);
    } catch {
      continue;
    }
    if (url.origin !== start.origin || (url.protocol !== "http:" && url.protocol !== "https:")) continue;
    const path = pathOf(url);
    if (seen.has(path) || UNSAFE_LINK.test(`${url.pathname} ${link.text}`)) continue;
    // files, not pages
    if (/\.(pdf|zip|png|jpe?g|gif|svg|webp|mp4|mp3|csv|xml|json|txt)$/i.test(url.pathname)) continue;
    seen.add(path);
    picked.push({ path, key: KEY_LINK.test(`${url.pathname} ${link.text}`) });
  }
  return picked
    .sort((a, b) => Number(b.key) - Number(a.key))
    .slice(0, max)
    .map((p) => p.path);
}

function pathOf(url: URL): string {
  return `${url.pathname}${url.search}` || "/";
}

/** Reads the links on the page you're on (anchors only; nothing is clicked). */
export async function readLinks(page: Page): Promise<FoundLink[]> {
  return page.$$eval("a[href]", (anchors) =>
    anchors.map((a) => ({ path: (a as HTMLAnchorElement).href, text: (a.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60) })),
  );
}

/** What usually comes before the error itself: "Oops!", "Sorry,", "Error". */
const LEAD = /^(?:\W+|oops\b|whoops\b|sorry\b|error\b|the\b|this\b)+/i;
const NOT_FOUND = [
  /^404\b.{0,40}$/i,
  /^(?:page |route |url )?not found\b.{0,20}$/i,
  /^page (?:could not|couldn.t|can.t|cannot) be found\b.{0,20}$/i,
  /^page (?:does not|doesn.t) exist\b.{0,20}$/i,
];
/** An error screen is short. An article called "404 explained" isn't. */
const ERROR_SCREEN_MAX = 3000;

function saysNotFound(text: string): boolean {
  const clean = text.replace(/\s+/g, " ").trim().replace(LEAD, "");
  return NOT_FOUND.some((pattern) => pattern.test(clean));
}

/**
 * "404", "not found" or a blank page. SPAs (Vite, React Router, Lovable and Bolt templates) answer 200 and draw
 * their "not found" screen with JavaScript, so the status code alone can't tell.
 */
export function looksLikeErrorScreen(title: string, heading: string, bodyText: string): string | undefined {
  // "Page not found | My app", "My app - 404"
  const notFound = title.split(/\s[|–—·:-]\s/).some(saysNotFound) || saysNotFound(heading) || /^\s*404\b/.test(bodyText);
  if (notFound && bodyText.length <= ERROR_SCREEN_MAX) return `The page shows a "not found" screen ("${(heading || title).trim().slice(0, 80)}").`;
  if (bodyText.trim().length < 5) return "The page is blank: nothing was drawn on the screen.";
  return undefined;
}

/**
 * React found that the server's HTML didn't match the browser's (a date, a time zone) and redrew the page by
 * itself. Visitors rarely notice, so it isn't a crash. The report still lists it with the console errors.
 */
export function isHydrationError(message: string): boolean {
  if (/Minified React error #(?:418|422|423|425)\b/.test(message)) return true;
  return /hydrat/i.test(message) && /fail|mismatch|did ?n.t match|did not match|error while hydrating/i.test(message);
}

async function readScreen(page: Page) {
  return page.evaluate(() => ({
    title: document.title,
    heading: document.querySelector("h1")?.textContent ?? "",
    body: document.body?.innerText ?? "",
  }));
}

/** Rejects when the page keeps opening itself (location.replace, meta refresh). Server redirects don't count. */
function watchReloads(page: Page): Promise<never> {
  const opened = new Map<string, number>();
  const loop = new Promise<never>((_, reject) => {
    page.on("request", (request) => {
      if (!request.isNavigationRequest() || request.redirectedFrom() || request.frame() !== page.mainFrame()) return;
      const times = (opened.get(request.url()) ?? 0) + 1;
      opened.set(request.url(), times);
      if (times >= RELOAD_LIMIT) reject(new ReloadLoop());
    });
  });
  // it can reject when nobody is waiting for it
  loop.catch(() => {});
  return loop;
}

class ReloadLoop extends Error {
  constructor() {
    super("The page keeps reloading itself, so visitors can't use it. Look for a redirect that points to the same page.");
  }
}

/** Opens one link in its own tab. Returns what's wrong with it, if anything. */
async function lookAtLink(context: BrowserContext, url: string): Promise<string | undefined> {
  const page = await context.newPage();
  const loop = watchReloads(page);
  const notFound = async () => {
    const facts = await readScreen(page);
    // a blank page isn't proof here: this look is too short for a slow one
    return facts.body.trim().length >= 5 && looksLikeErrorScreen(facts.title, facts.heading, facts.body) !== undefined;
  };
  const visit = async () => {
    // only the text matters: images and fonts would slow it down
    await page.route("**/*", (route) => (["image", "font", "media"].includes(route.request().resourceType()) ? route.abort() : route.fallback()));
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 8000 });
    const status = response?.status() ?? 200;
    // 401, 403 and 429: the page wants a login or turned an automated browser away
    if (status === 404 || status === 410 || status >= 500) return `the server answered ${status}`;
    if (status >= 400) return undefined;
    await page.waitForLoadState("networkidle", { timeout: 2500 }).catch(() => {});
    if (!(await notFound())) return undefined;
    // some apps show "not found" for a moment, until their data arrives
    await page.waitForTimeout(1200);
    return (await notFound()) ? 'shows a "not found" screen' : undefined;
  };
  const visiting = visit();
  visiting.catch(() => {});
  try {
    return await Promise.race([visiting, loop]);
  } catch (error) {
    // a slow link isn't proof of a problem
    return error instanceof ReloadLoop ? "keeps reloading itself" : undefined;
  } finally {
    await page.close().catch(() => {});
  }
}

/** One journey for the links that don't get their own: it reports every broken one, not only the first. */
export function linksJourney(paths: string[]): Journey {
  const noun = paths.length === 1 ? "link" : "links";
  return {
    name: `${paths.length} other ${noun}`,
    steps: [
      {
        name: `Open ${paths.length} other ${noun} from the start page`,
        run: async ({ page, context, baseURL }) => {
          const started = Date.now();
          const found = new Map<string, string>();
          const queue = [...paths];
          await Promise.all(
            Array.from({ length: LINK_TABS }, async () => {
              for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
                if (Date.now() - started > LINKS_BUDGET_MS) return;
                const problem = await lookAtLink(context, new URL(path, baseURL).href);
                if (problem) found.set(path, problem);
              }
            }),
          );
          const broken = paths.filter((path) => found.has(path));
          if (!broken.length) return;
          // the screenshot in the report shows the first broken one
          const first = broken.find((path) => !found.get(path)!.includes("reloading"));
          if (first) {
            await page.goto(first, { waitUntil: "load", timeout: 8000 }).catch(() => {});
            await page.waitForLoadState("networkidle", { timeout: 2500 }).catch(() => {});
          }
          throw new Error(`${broken.length} of ${paths.length} ${noun} ${broken.length === 1 ? "leads" : "lead"} to a page that doesn't work: ${broken.map((path) => `${path} ${found.get(path)}`).join(" | ")}`);
        },
      },
    ],
  };
}

/** The last journey of `check` looks at many links: the summaries count it apart from the pages. */
export function splitLinks<T extends { name: string }>(journeys: T[]): { pages: T[]; links?: T } {
  const isLinks = (journey: T) => /^\d+ other links?$/.test(journey.name);
  return { pages: journeys.filter((j) => !isLinks(j)), links: journeys.find(isLinks) };
}

/** A read-only journey for one page. Each journey keeps its own record of crashes and server errors. */
export function pageJourney(path: string, name: string): Journey {
  const crashes: string[] = [];
  const serverErrors: string[] = [];
  let origin = "";

  const steps: Step[] = [
    {
      name: `Open ${path}`,
      run: async ({ page, baseURL }) => {
        origin = new URL(baseURL).origin;
        const loop = watchReloads(page);
        page.on("pageerror", (error) => {
          if (!isHydrationError(error.message)) crashes.push(`${error.name}: ${error.message}`);
        });
        page.on("response", (response) => {
          const status = response.status();
          let sameOrigin = false;
          try {
            sameOrigin = new URL(response.url()).origin === origin;
          } catch {
            // data: and blob: URLs
          }
          // the page itself is checked by this step; its status doesn't count twice
          if (status >= 500 && sameOrigin && !response.request().isNavigationRequest()) {
            serverErrors.push(`${response.request().method()} ${new URL(response.url()).pathname} → ${status}`);
          }
        });
        const loading = page.goto(path, { waitUntil: "load" });
        loading.catch(() => {});
        const response = await Promise.race([loading, loop]);
        await Promise.race([page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {}), loop]);
        if (response && response.status() >= 400) throw new Error(`The server answered ${response.status()} ${response.statusText()} for ${path}.`);
      },
    },
    {
      name: "Show the page, not an error screen",
      run: async ({ page }) => {
        const facts = await readScreen(page);
        const problem = looksLikeErrorScreen(facts.title, facts.heading, facts.body);
        if (problem) throw new Error(problem);
      },
    },
    {
      name: "No JavaScript crash",
      run: () => {
        if (crashes.length) throw new Error(`The page crashed with ${crashes.length === 1 ? "an uncaught error" : `${crashes.length} uncaught errors`}: ${crashes.slice(0, 3).join(" | ")}`);
      },
    },
    {
      name: "No server errors from your app",
      run: () => {
        if (serverErrors.length) throw new Error(`Your app answered with a server error: ${serverErrors.slice(0, 3).join(" | ")}`);
      },
    },
  ];
  return { name, steps };
}

/**
 * The config `check` runs: the start page, then each linked page (`paths` comes from pickPages, key ones first).
 * The ones after MAX_EXTRA_PAGES share one quick journey.
 */
export function smokeConfig(startPath: string, paths: string[], timeout?: number): Config {
  const others = paths.slice(MAX_EXTRA_PAGES);
  return {
    timeout,
    journeys: [
      pageJourney(startPath, startPath === "/" ? "home" : startPath),
      ...paths.slice(0, MAX_EXTRA_PAGES).map((path) => pageJourney(path, path)),
      ...(others.length ? [linksJourney(others)] : []),
    ],
  };
}

/**
 * Opens the start page once to read its links. Headers (like a preview bypass) go to your app's origin only.
 * Returns the final URL (after redirects) and the links it found.
 */
export async function discover(
  url: string,
  options: { channel?: string; headed?: boolean; headers?: Record<string, string>; timeout?: number; blockPrivateNetwork?: boolean },
): Promise<{ finalURL: URL; links: FoundLink[] }> {
  const { chromium } = await import("playwright");
  let browser;
  try {
    browser = await chromium.launch({ headless: !options.headed, channel: options.channel });
  } catch (error) {
    if (/Executable doesn't exist|playwright install/i.test(String((error as Error).message))) {
      throw new UsageError(options.channel ? `Couldn't start ${options.channel}. Is it installed?` : "The browser isn't installed yet. Run: npx stillworks install");
    }
    throw error;
  }
  try {
    const origin = new URL(url).origin;
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const headers = options.headers ?? {};
    if (Object.keys(headers).length) {
      await context.route("**/*", (route) => {
        const request = route.request();
        let same = false;
        try {
          same = new URL(request.url()).origin === origin;
        } catch {
          // data: and blob:
        }
        return same ? route.continue({ headers: { ...request.headers(), ...headers } }) : route.continue();
      });
    }
    if (options.blockPrivateNetwork) await guardContext(context);
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "load", timeout: (options.timeout ?? 10_000) * 3 }).catch(() => undefined);
    await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
    const links = await readLinks(page).catch(() => []);
    return { finalURL: new URL(page.url() || url), links };
  } finally {
    await browser.close().catch(() => {});
  }
}
