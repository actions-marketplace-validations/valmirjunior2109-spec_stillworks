import { looksLikeJourneyProblem } from "./report.js";
import type { JourneyResult } from "./runner.js";

const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const paint = (code: string) => (text: string) => (useColor ? `\u001b[${code}m${text}\u001b[0m` : text);
export const green = paint("32");
export const red = paint("31");
export const dim = paint("2");
export const bold = paint("1");

export function journeyLines(journey: JourneyResult, width: number): string[] {
  const name = journey.name.padEnd(width);
  const time = dim(`${(journey.durationMs / 1000).toFixed(1)}s`);
  if (journey.status === "skipped") return [`  ${dim("-")} ${dim(name)}  ${dim("skipped")}`];
  if (journey.status === "passed") return [`  ${green("✓")} ${name}  ${dim(`${journey.steps.length} steps ·`)} ${time}`];
  const lines: string[] = [];
  const index = journey.failedStep;
  if (index !== undefined) {
    const step = journey.steps[index];
    lines.push(`  ${red("✗")} ${name}  failed at step ${index + 1}/${journey.steps.length}: "${step.name}" ${dim("·")} ${time}`);
    if (step.error) lines.push(dim(`      ${step.error.split("\n")[0]}`));
  } else {
    lines.push(`  ${red("✗")} ${name}  ${journey.reason ?? "failed"}`);
  }
  const extra: string[] = [];
  if (journey.consoleErrors.length) extra.push(`${journey.consoleErrors.length} console ${journey.consoleErrors.length === 1 ? "error" : "errors"}`);
  const firstRequest = journey.failedRequests[0];
  if (firstRequest) {
    const more = journey.failedRequests.length > 1 ? ` +${journey.failedRequests.length - 1} more` : "";
    extra.push(`${firstRequest.method} ${firstRequest.url} → ${firstRequest.status ?? firstRequest.failure}${more}`);
  }
  if (extra.length) lines.push(dim(`      ${extra.join(" · ")}`));
  else if (looksLikeJourneyProblem(journey)) lines.push(dim("      no errors on the page: check the screenshot, the step's selector may not match"));
  return lines;
}

