# MCP and agent directories

People choosing tools for their agent browse these, and so do agents. Unlike a launch post, a listing keeps
sending people for months. Every entry below uses the same text, from "Text to reuse" at the end.

## Already listed (nothing to do)

| Where | How it stays current |
| --- | --- |
| Official MCP Registry, `io.github.valmirjunior2109-spec/stillworks` | The release workflow publishes every version (0.3.0 is live) |
| [Glama](https://glama.ai/mcp/servers/valmirjunior2109-spec/stillworks) | Indexes the repo; `glama.json` claims it |
| Claude Code plugin marketplace (this repo) | `.claude-plugin/marketplace.json`; install with `/plugin marketplace add valmirjunior2109-spec/stillworks` |
| Cursor one-click install | The `cursor://` link in the README |

## To do, once each (about 2 minutes apiece)

Order: biggest audience first.

1. **GitHub repo settings** (gear icon next to "About" on the repo page)
   - Description: the "One line" below.
   - Topics: `mcp`, `mcp-server`, `model-context-protocol`, `ai-agents`, `coding-agents`, `claude-code`, `cursor`,
     `ai-coding`, `vibe-coding`, `playwright`, `e2e-testing`, `end-to-end-testing`, `browser-testing`,
     `regression-testing`, `testing-tools`, `developer-tools`, `typescript`, `cli`, `qa`, `verification`
     (20, GitHub's maximum). The `mcp` topics are how GitHub search, Glama and PulseMCP find MCP servers.
2. **Smithery** (smithery.ai): sign in with GitHub, "Add server", pick this repo. Local server; command
   `npx -y stillworks mcp`.
3. **PulseMCP** (pulsemcp.com): it picks up servers from the official registry by itself; if stillworks isn't
   there a few days after a release, use "Submit" with the GitHub URL.
4. **mcp.so**: "Submit", paste the GitHub URL, then the description.
5. **Cursor Directory** (cursor.directory/mcp): "Submit", GitHub URL, description, and the one-click install link
   from the README.
6. **awesome-mcp-servers** (github.com/punkpeye/awesome-mcp-servers): pull request with the line below, in
   alphabetical order under "Testing" (or "Browser Automation" if Testing is gone). Read their CONTRIBUTING first.
7. **awesome-claude-code, awesome-cursorrules, awesome-playwright**: see [awesome-lists.md](awesome-lists.md).

## Text to reuse

**Name:** stillworks

**One line (also the GitHub description, 212 characters):**

> The verification loop for AI coding agents: runs your app's user journeys in a real browser on every change and hands your agent a bug report and a GIF replay of what broke. MCP server for Claude Code and Cursor.

**Description:**

> stillworks is the verification loop for AI coding agents. `npx stillworks dev` finds your dev server, runs your
> user journeys (signup, login, checkout) in a real browser, and runs them again every time a file changes, yours
> or your agent's. When one breaks, the agent gets the failed step, console errors, failed requests with the
> server's response, screenshots and a GIF replay of the journey.
>
> As an MCP server (`npx -y stillworks mcp`) it gives the agent four tools: `save_journey` (the agent writes a
> journey for the flow it just built, and stillworks runs it at once), `run_journeys`, `list_journeys` and
> `check_app` (zero-setup check of an app and its key pages). No URL needed on your machine. MIT, no telemetry,
> no account.

**Categories / tags:** testing, browser automation, developer tools, coding agents, playwright, e2e, vibe coding

**awesome-mcp-servers line** (check their emoji legend when you submit: 📇 TypeScript, 🏠 local):

```md
- [valmirjunior2109-spec/stillworks](https://github.com/valmirjunior2109-spec/stillworks) 📇 🏠 - Verification loop for coding agents: runs your app's user journeys in a real browser on every change and returns the failed step, console errors, failed requests and a GIF replay. The agent can save new journeys with `save_journey`.
```
