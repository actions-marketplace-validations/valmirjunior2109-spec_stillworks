# stillworks

**The verification loop for AI coding agents.** Your agent writes the code. stillworks checks it still works, in a real browser, every time a file changes, and hands the agent a report it can fix.

[![npm](https://img.shields.io/npm/v/stillworks?color=9147ff&label=npm)](https://www.npmjs.com/package/stillworks)
[![license: MIT](https://img.shields.io/badge/license-MIT-9147ff)](LICENSE)
[![CI](https://github.com/valmirjunior2109-spec/stillworks/actions/workflows/ci.yml/badge.svg)](https://github.com/valmirjunior2109-spec/stillworks/actions/workflows/ci.yml)
[![stillworks MCP server](https://glama.ai/mcp/servers/valmirjunior2109-spec/stillworks/badges/score.svg)](https://glama.ai/mcp/servers/valmirjunior2109-spec/stillworks)

Claude Code, Cursor and Codex write code fast. The code compiles, passes lint and tests, and signup is still broken, often in a file the agent wasn't supposed to touch. The agent says "done" because nothing told it otherwise.

stillworks closes that loop:

```
npx stillworks dev
  ● http://localhost:3000 · Next.js            found your dev server, no config
  ✓ all 3 journeys passed · 2.4s
    watching for changes

  (your agent edits app/api/signup/route.ts)

  ✗ 1 of 3 journeys failed · 10.6s
    signup  failed at step 4/4: "See the welcome screen"
        POST /api/signup → 500
        for your agent: verify-report/REPORT.md
```

- **Finds your app by itself.** Next.js, Vite, Nuxt, Astro, SvelteKit, Remix, Angular, Express, Hono and more: it reads `package.json` and finds the dev server. No URL to pass.
- **Journeys your agent writes.** One file per flow: `journeys/signup.journey.ts`, plain Playwright steps. Through MCP the agent saves a journey for the flow it just built (`save_journey`), and stillworks runs it on the spot.
- **Reruns on every change** with `stillworks dev`, or when the agent finishes with the Claude Code hook, or on every PR with the GitHub Action.
- **A report written for the agent:** the step that failed, console errors, failed requests with the server's response, a screenshot, and a GIF replay of the journey.
- **Zero setup first look:** `npx stillworks check` opens your app and its key pages, read-only.
- **Node.js and TypeScript native,** MIT, no telemetry. Free and open source, for good.

<p align="center">
  <img src="assets/demo.gif" alt="stillworks running three journeys in the terminal: signup fails at step 4 with POST /api/signup returning 500, login and checkout pass" width="760">
</p>
<!-- To re-record the GIF, see assets/RECORDING.md -->

stillworks is the open-source part of the [Publishub](https://getpublishub.com/?utm_source=gh_readme_top) ecosystem: stillworks guards your app while you build, [Publishub Cloud](#the-publishub-ecosystem) guards it once it's live.

## Quickstart

```sh
npx stillworks install          # one time: downloads Chromium
npm run dev                     # start your app as usual
npx stillworks dev              # in another terminal: the loop
```

With no journeys yet, `dev` checks your key pages (signup, login, pricing, dashboard first) on every change. Then add the flows that matter, yourself or through your agent:

```sh
claude mcp add stillworks -- npx -y stillworks mcp
# then ask: "save a stillworks journey for signup"
```

The agent writes `journeys/signup.journey.ts`, stillworks runs it right away, and from then on `dev` runs it on every change.

**Just one run, no watching:**

```sh
npx stillworks check            # zero setup: your app and its key pages, read-only
npx stillworks run              # every journey, once
```

Both exit with code `1` when something breaks. Open `verify-report/REPORT.md` and paste it into your agent. Pass `--url` to check another address, like a deployed preview.

> **No terminal?** If you build with Lovable, Bolt or v0, [check your deployed app online with Publishub Check](https://getpublishub.com/check?utm_source=gh_readme_check): same engine, in your browser, no install.

Works on macOS, Linux and Windows with Node.js 20 or newer.

- **Checking a site you don't own?** Keep it to read-only journeys (open pages, look for text). The example journeys from `init` sign up and pay, so `stillworks` refuses to run them against anything but `localhost`.
- **Windows PowerShell says "running scripts is disabled"?** Use `npx.cmd` instead of `npx` (for example `npx.cmd stillworks dev`), or run the commands from Command Prompt.
- Add `stillworks` to your devDependencies (`npm i -D stillworks`) so journey files get types and autocomplete in your editor.

## What your agent gets

Here's the real report from [the demo app](examples/demo-app/server.mjs). Its signup API was "refactored" to read `emailAddress` while the form still sends `email`. TypeScript can't see it, the unit tests pass, and the user sees a button that does nothing.

````markdown
## The `signup` journey failed at step 4 of 4: "See the welcome screen"

Steps that passed before it: 1. Open the signup page · 2. Fill in email and password · 3. Submit the form

Error:

```
locator.waitFor: Timeout 10000ms exceeded.
- waiting for getByText(/welcome/i).first() to be visible
```

Page URL when it failed: http://localhost:3000/signup

Console errors:

- Create your account failed: 500 {"error":"TypeError: Cannot read properties of undefined (reading 'toLowerCase')"} (at /signup:23)

Failed requests:

- POST /api/signup → 500 Internal Server Error
  Response: `{"error":"TypeError: Cannot read properties of undefined (reading 'toLowerCase')"}`

Screenshot: verify-report/screenshots/signup-04-see-the-welcome-screen.png

Fix this without changing unrelated files. Find the root cause (start from the failed requests and console errors above); don't change the journey or weaken the check to make it pass. These journeys still pass, keep them passing: `login`, `checkout`.

When you're done, run `npx stillworks run --url http://localhost:3000` and confirm every journey passes.
````

The full file is in [examples/REPORT.example.md](examples/REPORT.example.md). Every run also writes `verify-report/report.json` for scripts and a screenshot of every step.

**A replay of every failed journey:** `verify-report/replays/<journey>.gif` plays the steps that ran, one frame each, with a caption bar that turns red on the step that broke. Send it to a teammate or show it to an agent that reads images. Built from the screenshots with [gifenc](https://github.com/mattdesl/gifenc); nothing is recorded beyond them.

## Writing journeys

A journey is a flow a real user goes through, as a list of named steps. Each step is plain [Playwright](https://playwright.dev/docs/locators), so anything Playwright can do, a step can do. Put each one in its own file under `journeys/`:

```ts
// journeys/signup.journey.ts
import { defineJourney } from "stillworks";

export default defineJourney({
  steps: [
    { name: "Open the signup page", run: ({ page }) => page.goto("/signup") },
    {
      name: "Fill in email and password",
      run: async ({ page }) => {
        await page.getByLabel("Email").fill(`test+${Date.now()}@example.com`);
        await page.getByLabel("Password").fill("correct-horse-battery-staple");
      },
    },
    { name: "Submit the form", run: ({ page }) => page.getByRole("button", { name: "Create account" }).click() },
    { name: "See the welcome screen", run: ({ page }) => page.getByText("Welcome").waitFor() },
  ],
});
```

The journey is named after the file (`signup`), unless you set `name`. Files ending in `.journey.ts`, `.journey.js` or `.journey.mjs` are picked up.

Settings shared by every journey (timeout, headers, `baseURL`…) go in an optional `journeys.config.ts`, which can hold journeys too. `npx stillworks init` creates one with examples. Journeys from both places run together:

```ts
// journeys.config.ts
import { defineConfig } from "stillworks";

export default defineConfig({
  timeout: 10_000,
  journeys: [], // journeys/*.journey.ts are added to these
});
```

Tips:

- Name steps the way you'd describe them to a person. The names end up in the prompt your agent reads.
- Prefer `getByRole` and `getByLabel` over CSS selectors. They survive refactors, and they break when accessibility does.
- Every journey starts with fresh cookies. Use a test account for login and test mode for payments, never real ones. Read its password with `env("TEST_PASSWORD")` (exported by `stillworks`) instead of writing it in the file.
- Ask your agent to write them: *"Save a stillworks journey for inviting a teammate."* With the MCP server, `save_journey` writes the file, checks it loads and runs it at once; a file that doesn't load is never saved.

| Option | Default | What it does |
| --- | --- | --- |
| `baseURL` | the dev server running here | The app to check. `--url` and `STILLWORKS_URL` override it. |
| `timeout` | `10000` | Max time for each action or wait, in ms. |
| `failOnConsoleErrors` | `false` | Fail a journey when the page logs an error, even if every step passed. |
| `ignoreConsole` | `[]` | Console errors to ignore (strings or RegExps). |
| `ignoreRequests` | `[]` | Request URLs to leave out of "failed requests". |
| `headers` | `{}` | Headers sent only to your app's origin, e.g. a preview protection bypass. |
| `viewport` | `1280×800` | Browser size. |

## Recipes

Ready-made journeys for the bugs that slip past a green build, each tested against the demo app:

- **[Read the data back](recipes/read-the-data-back.ts):** catches a form that says "Saved!" while nothing was saved, like a Supabase insert blocked by row-level security (RLS) whose error the code never checks.
- **[Log in with a test account](recipes/login-with-test-account.ts):** credentials from environment variables, never written in the file.

More in [recipes/](recipes/README.md).

## Use it with your agent

**Claude Code**
- **Plugin (one step):** `/plugin marketplace add valmirjunior2109-spec/stillworks`, then `/plugin install stillworks@stillworks`. It adds the `/verify` command and the MCP server. [Details](integrations/claude-code-plugin/README.md)
- Or `npx stillworks init --claude` adds a `/verify` command: Claude runs the journeys, reads the report, fixes the bug and runs them again.
- To check automatically every time Claude finishes, add the [Stop hook](integrations/claude-code/README.md). It skips turns where no file changed and never blocks Claude when the app isn't running.

**As an MCP server (Claude Code, Cursor, VS Code, Windsurf, Codex, Lovable, Bolt, Replit…):** your agent closes the loop itself, with four tools:

| Tool | What the agent does with it |
| --- | --- |
| `check_app` | zero setup, read-only: checks the app and its key pages |
| `run_journeys` | runs every journey after a change, before saying "done" |
| `save_journey` | writes `journeys/<name>.journey.ts` for the flow it just built; stillworks checks it loads and runs it at once |
| `list_journeys` | sees which flows are covered and how each did last time |

URLs are optional: the tools find the dev server running on your machine.

- Claude Code: `claude mcp add stillworks -- npx -y stillworks mcp`
- Cursor: [one-click install](cursor://anysphere.cursor-deeplink/mcp/install?name=stillworks&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsInN0aWxsd29ya3MiLCJtY3AiXX0=), or add to `.cursor/mcp.json`:

  ```json
  { "mcpServers": { "stillworks": { "command": "npx", "args": ["-y", "stillworks", "mcp"] } } }
  ```

- VS Code, Windsurf, Codex, Claude Desktop, Gemini CLI: [setup for each one](integrations/README.md#on-your-machine).
- **Lovable, Bolt, Replit, claude.ai, ChatGPT** run in the cloud and connect to a URL instead: `npx stillworks mcp --http --hosted` serves `check_app` for public URLs, with private networks blocked. [Deploy it with the Dockerfile](integrations/README.md#hosting-the-server) and [connect each tool](integrations/README.md#in-the-cloud-lovable-bolt-replit-claudeai-chatgpt).

Run `npx stillworks install` once first, so the browser is there.

**Cursor:** `npx stillworks init --cursor` adds a [rule](integrations/cursor/rules/stillworks.mdc) that tells the agent to verify after every change.

**Codex, GitHub Copilot, Windsurf:** paste [this section](integrations/agents-md/AGENTS.md) into your `AGENTS.md`.

**GitHub Actions + Vercel previews:** `npx stillworks init --github` adds a [workflow](integrations/github-actions/stillworks.yml). It runs your journeys against every successful preview deploy and puts the report in the run summary. Deployment Protection is supported.

Or use the action in a workflow you already have:

```yaml
- uses: valmirjunior2109-spec/stillworks@v0.1.3
  with:
    url: ${{ github.event.deployment_status.environment_url }}
    # optional: config, journeys ("signup login"), headers ("x-vercel-protection-bypass: ..."), working-directory
```

It installs Chromium, runs the journeys, fails the job when one breaks, adds `REPORT.md` to the run summary and uploads the screenshots. Outputs: `result` (`passed` or `failed`) and `report`.

## Show it in your README

When every journey passes, `REPORT.md` includes this badge to paste into your README:

[![tested with stillworks](https://img.shields.io/badge/tested%20with-stillworks-9147ff)](https://github.com/valmirjunior2109-spec/stillworks)

```md
[![tested with stillworks](https://img.shields.io/badge/tested%20with-stillworks-9147ff)](https://github.com/valmirjunior2109-spec/stillworks)
```

It's a static image: it says your app is tested with stillworks, not that the last run passed. `--no-promo` leaves it out of the report.

## When a journey fails but the app looks fine

If a step times out and the page logged no errors and no request failed, the journey's selector probably doesn't match the page (different text, a button instead of a link, content that loads later). The terminal and `REPORT.md` say so, and tell your agent to check the screenshot before changing the app.

## The Publishub ecosystem

stillworks is the open-source piece of [Publishub](https://getpublishub.com/?utm_source=gh_readme), which builds the verification layer for apps written by AI agents. Same engine, same report, three places it runs:

| | Where it runs | Status |
| --- | --- | --- |
| **stillworks** | your machine and your CI: `dev`, the hook, MCP, the GitHub Action | ✅ free, open source, MIT |
| **Publishub Cloud** | your live app, with no terminal: [Publishub Check](https://getpublishub.com/check?utm_source=gh_readme) (free summary, full report US$ 9) and **Publishub Monitor** (a check every day, an email when something new breaks, US$ 19/month) | ✅ available today for public pages · journeys on the live app planned |
| **Publishub Agent** | gets the report and fixes the bug by itself, then proves it with stillworks | planned |

stillworks stays free and complete on its own: nothing in it is locked or waits for an account.

- **[Check your deployed app →](https://getpublishub.com/check?utm_source=gh_readme)** a free summary in about a minute, in the browser.
- **[Publishub Monitor →](https://getpublishub.com/?utm_source=gh_readme#pricing)** for when your app is live and you can't watch it every day.

## CLI

```
npx stillworks dev [--url <url>] [--config <file>] [--out <dir>] [--header "name: value"]... [--timeout <ms>] [--channel chrome|msedge]
npx stillworks check [url] [--out <dir>] [--header "name: value"]... [--timeout <ms>] [--channel chrome|msedge] [--headed] [--no-promo]
npx stillworks init [--claude] [--cursor] [--github] [--skip-install] [--force]
npx stillworks run [--url <url>] [--config <file>] [--out <dir>] [--journey <name>]...
                   [--header "name: value"]... [--timeout <ms>] [--channel chrome|msedge]
                   [--headed] [--no-promo]
npx stillworks install [--with-deps]
npx stillworks hook claude-code
npx stillworks mcp
```

- **Exit codes:** `0` every journey (or page) passed · `1` one failed · `2` setup problem (no journeys, app not reachable, unknown journey).
- **`dev`** finds the dev server (or waits for it), runs the journeys, then reruns them whenever a file in the project changes. It ignores `node_modules`, build output, caches and the report folder. With no journeys yet, it runs the same page checks as `check`. It runs until Ctrl+C.
- **No `--url`?** `run`, `check`, `dev`, the hook and the MCP tools use `STILLWORKS_URL`, then `baseURL` in the config, then the dev server running here: they read `package.json` for the framework and its usual port (and `-p`/`--port`/`PORT=` in your dev script, and `$PORT`), and try the common ones.
- **`check`** needs no config. It opens the URL plus up to 6 pages linked from it, and runs four read-only steps on each: open the page (it must not reload forever), see it isn't an error screen, no JavaScript crash, no 5xx from your app. Then it takes a quick look at up to 20 other links on the start page, to find the ones that lead to a broken page. React hydration mismatches are listed in the report but don't fail the check, because React redraws the page by itself.
- **`--channel`** uses a Chrome or Edge you already have instead of downloading Chromium.
- **`--header`** sends a header to your app's origin only, never to third parties. Use it for things like `x-vercel-protection-bypass`.

### Privacy and the one promo line

- **No telemetry.** `stillworks` collects nothing and sends nothing anywhere. The only network requests it makes are to the URL you check. Chromium is downloaded by Playwright when you run `install`.
- At the end of `run` and `check`, it prints one line about Publishub Monitor, which checks your live app every day (`utm_source=gh_cli_fail` when something broke, `gh_cli` when everything passed). `init` prints a similar line once, at the end of setup. `dev` never prints it.
  - Turn it off with `--no-promo` or `NO_PUBLISHUB_PROMO=1`.
  - The Claude Code hook never prints it.
  - `REPORT.md` ends with a one-line footer linking to Publishub (a different one when something failed).

## Try it on the demo app

```sh
git clone https://github.com/valmirjunior2109-spec/stillworks && cd stillworks
npm install && npm run build && node dist/cli.js install
npm run demo:broken                                # in one terminal
node dist/cli.js run --url http://127.0.0.1:4173 --config templates/journeys.config.ts
```

Signup fails at step 4 and login and checkout pass. Stop the app, run `npm run demo` instead, and all three pass.

To see `check` catch a missing page, a JavaScript crash and a 500 with no setup: `node examples/demo-app/server.mjs --break=pages`, then `node dist/cli.js check http://127.0.0.1:4173`.

## Contributing

Bug reports, journey templates for common stacks (Next.js + Supabase auth, Clerk, Stripe Checkout…) and integrations for more agents are all welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). Want a journey you don't know how to write? [Open a journey request](https://github.com/valmirjunior2109-spec/stillworks/issues/new?template=journey_request.yml).

If stillworks caught a bug for you, a ⭐ on the repo helps other people building with AI find it.

## License

[MIT](LICENSE). stillworks is the open-source part of [Publishub](https://getpublishub.com/?utm_source=gh_readme), the verification layer for apps built by AI agents.
