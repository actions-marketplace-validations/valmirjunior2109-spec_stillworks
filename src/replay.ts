import { readFileSync, writeFileSync } from "node:fs";
import gifenc from "gifenc";
import type { Browser } from "playwright";
import type { JourneyResult } from "./runner.js";

/**
 * A replay of a failed journey as an animated GIF: one frame per step that ran, from the screenshots the run
 * already took, each with a caption bar ("3/4 ✓ Fill in the form"). The last frame, the failure, stays longer.
 * A person sees the bug happen; an agent that reads images gets the same story in one file.
 *
 * The browser decodes and draws the screenshots (no image library needed); gifenc encodes the GIF.
 */

export const REPLAY_WIDTH = 720;
const STEP_DELAY_MS = 1100;
const LAST_DELAY_MS = 3200;

export interface Frame {
  png: string;
  caption: string;
  state: "passed" | "failed";
}

/** The frames of a journey: the steps that ran and have a screenshot, in order. */
export function replayFrames(journey: JourneyResult): Frame[] {
  const total = journey.steps.length;
  const frames: Frame[] = [];
  journey.steps.forEach((step, i) => {
    if (step.status === "skipped" || !step.screenshot) return;
    const mark = step.status === "failed" ? "✗" : "✓";
    frames.push({ png: step.screenshot, caption: `${journey.name} · ${i + 1}/${total} ${mark} ${step.name}`, state: step.status === "failed" ? "failed" : "passed" });
  });
  return frames;
}

/** Writes the GIF and returns its path, or undefined when there's nothing to show or the browser couldn't draw it. */
export async function writeReplay(browser: Browser, journey: JourneyResult, file: string): Promise<string | undefined> {
  const frames = replayFrames(journey);
  if (!frames.length) return undefined;
  const page = await browser.newPage();
  try {
    const drawn = await page.evaluate(
      async ({ frames, width }) => {
        const out: { width: number; height: number; data: string }[] = [];
        for (const frame of frames) {
          const image = new Image();
          image.src = `data:image/png;base64,${frame.png}`;
          await image.decode();
          const bar = 34;
          const shotHeight = Math.round((image.height / image.width) * width);
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = shotHeight + bar;
          const ctx = canvas.getContext("2d")!;
          ctx.drawImage(image, 0, 0, width, shotHeight);
          ctx.fillStyle = frame.state === "failed" ? "#b42318" : "#14532d";
          ctx.fillRect(0, shotHeight, width, bar);
          ctx.fillStyle = "#ffffff";
          ctx.font = "600 15px system-ui, -apple-system, Segoe UI, sans-serif";
          ctx.textBaseline = "middle";
          let text = frame.caption;
          while (ctx.measureText(text).width > width - 24 && text.length > 4) text = `${text.slice(0, -2)}…`;
          ctx.fillText(text, 12, shotHeight + bar / 2);
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          // base64 in chunks: one big String.fromCharCode call overflows the stack
          let binary = "";
          for (let i = 0; i < pixels.length; i += 0x8000) binary += String.fromCharCode(...pixels.subarray(i, i + 0x8000));
          out.push({ width: canvas.width, height: canvas.height, data: btoa(binary) });
        }
        return out;
      },
      { frames: frames.map((f) => ({ ...f, png: readFileSync(f.png).toString("base64") })), width: REPLAY_WIDTH },
    );
    const gif = gifenc.GIFEncoder();
    drawn.forEach((frame, i) => {
      const rgba = new Uint8Array(Buffer.from(frame.data, "base64"));
      const palette = gifenc.quantize(rgba, 256);
      const index = gifenc.applyPalette(rgba, palette);
      gif.writeFrame(index, frame.width, frame.height, { palette, delay: i === drawn.length - 1 ? LAST_DELAY_MS : STEP_DELAY_MS, repeat: 0 });
    });
    gif.finish();
    writeFileSync(file, gif.bytes());
    return file;
  } catch {
    // a replay is a bonus: never fail the run because of it
    return undefined;
  } finally {
    await page.close().catch(() => {});
  }
}
