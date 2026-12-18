# Awesome lists and directories

Curated lists keep sending visitors for months. Each one has its own contribution rules: read CONTRIBUTING.md first and match the existing format exactly.

| Where | How to submit | Suggested entry |
| --- | --- | --- |
| awesome-claude-code (github.com/hesreallyhim/awesome-claude-code) | Their issue form for new resources (check the README) | Plugins / hooks: **stillworks**: verification loop for Claude Code. A plugin with the `/verify` command, a Stop hook and an MCP server: Claude writes journeys for the flows it builds (`save_journey`), and every change runs them in a real browser. Failures come back with the failed step, errors and a GIF replay. |
| awesome-cursorrules (github.com/PatrickJS/awesome-cursorrules) | Pull request adding a rule folder | Testing: rule that has the agent keep `npx stillworks dev` running, save a journey for each flow it builds, and fix what the report says broke. |
| awesome-playwright (github.com/mxschmitt/awesome-playwright) | Pull request | Tools: **stillworks**: verification loop for AI coding agents. Runs your user journeys (plain Playwright steps) on every change and writes each failure as a report for the agent, with a GIF replay. |
| Claude Code and Cursor Discord servers | #showcase / #share-your-work channels | Short community post from `x-community-post.md` + the GIF |
| Peerlist | See `peerlist.md` | |
| BetaList (submit Publishub) | See `betalist.md` | |
| Product Hunt | Later, once the repo has some stars and the README GIF shows real usage | |

One-line description to reuse everywhere:

> stillworks: the verification loop for AI coding agents. Runs your app's user journeys in a real browser on every change and hands your agent a bug report and a GIF replay of what broke. MIT.
