<!-- Paste this section into the AGENTS.md at the root of your project. Codex, GitHub Copilot, Windsurf, Cursor and others read it. -->

## Verify user journeys before finishing

This project uses stillworks: user journeys (signup, login, checkout…) live in `journeys/*.journey.ts` and run in a real browser.

1. After changing application code, make sure the dev server is running, then run `npx stillworks run --no-promo`
   (or call the `run_journeys` MCP tool). No URL needed: it finds the dev server.
2. If a journey fails, read `verify-report/REPORT.md` and the screenshot it points to, then fix the root cause.
   Don't change unrelated files, and don't weaken a journey to make it pass.
3. When you build or change a user-facing flow, add a journey for it: `journeys/<name>.journey.ts` with
   `export default defineJourney({ steps: [...] })` (or the `save_journey` MCP tool, which also runs it).
4. Repeat until every journey passes.
