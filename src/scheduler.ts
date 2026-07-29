// Adaptive scheduler: capture -> read -> history -> webhook -> page, on a poll
// interval that tightens as batteries drain.
//
//   >50%        -> highMs   (5 min default)
//   25-50%      -> midMs    (90 s)
//   <25%        -> lowMs    (30 s)
//   disconnected/error -> disconnectedMs (5 min)
//
// The interval is chosen by the LOWEST connected battery level across mics.

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { capture, type CaptureConfig } from "./capture";
import { MicHistory } from "./history";
import { WebhookNotifier, type WebhookConfig } from "./webhook";
import type { CaptureReading, Geometry } from "./types";
import type { Thresholds } from "./reader";

const STATE_JSON_PATH = join(import.meta.dir, "..", "state", "latest.json");

/** Write the latest reading as machine-readable JSON. Errors are logged, never thrown. */
async function writeStateJson(reading: CaptureReading, path = STATE_JSON_PATH): Promise<void> {
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify(reading, null, 2));
  } catch (err) {
    console.error(`[state] failed to write ${path}:`, err);
  }
}

export interface PollConfig {
  highMs: number;
  midMs: number;
  lowMs: number;
  disconnectedMs: number;
  highAbovePct: number;
  midAbovePct: number;
}

export interface SchedulerState {
  latest: CaptureReading | null;
  history: MicHistory;
  lastAlerts: Record<string, string | null>;
}

/** Pick the next poll interval from the current reading. */
export function nextIntervalMs(reading: CaptureReading, poll: PollConfig): number {
  if (reading.status !== "ok" || !reading.channels) return poll.disconnectedMs;
  const levels = reading.channels
    .filter((c) => c.connected && c.pct !== null)
    .map((c) => c.pct as number);
  if (levels.length === 0) return poll.disconnectedMs;
  const lowest = Math.min(...levels);
  if (lowest > poll.highAbovePct) return poll.highMs;
  if (lowest > poll.midAbovePct) return poll.midMs;
  return poll.lowMs;
}

export interface SchedulerDeps {
  captureConfig: CaptureConfig;
  geometry: Geometry;
  thresholds: Thresholds;
  poll: PollConfig;
  notifier: WebhookNotifier;
  lowTrigger: number; // fraction, for webhook observe()
  history: MicHistory;
  renderPage: (state: SchedulerState) => Promise<void> | void;
}

/** Run a single cycle: capture, record, alert, render. Returns the reading. */
export async function runCycle(deps: SchedulerDeps): Promise<CaptureReading> {
  const reading = await capture(deps.captureConfig, deps.geometry, deps.thresholds);

  if (reading.status === "ok" && reading.channels) {
    deps.history.record(reading.ts, reading.channels);
    for (const ch of reading.channels) {
      const frac = ch.pct === null ? 1 : ch.pct / 100;
      await deps.notifier.observe(ch.mic, frac, reading.ts, ch.connected);
    }
  }

  const lastAlerts: Record<string, string | null> = {};
  for (const mic of deps.history.mics()) lastAlerts[mic] = deps.notifier.lastAlert(mic);

  const state: SchedulerState = { latest: reading, history: deps.history, lastAlerts };
  await deps.renderPage(state);
  await writeStateJson(reading);
  return reading;
}

/** Long-running loop. Not used by tests. */
export async function runLoop(deps: SchedulerDeps, signal?: AbortSignal): Promise<void> {
  while (!signal?.aborted) {
    const reading = await runCycle(deps);
    const wait = nextIntervalMs(reading, deps.poll);
    const level = reading.channels
      ?.filter((c) => c.connected)
      .map((c) => `${c.mic}=${c.pct ?? "?"}%`)
      .join(" ");
    console.log(`[${reading.ts}] ${reading.status} ${level ?? ""} — next in ${Math.round(wait / 1000)}s`);
    await Bun.sleep(wait);
  }
}

// --- entrypoint -------------------------------------------------------------
if (import.meta.main) {
  const { MicHistory } = await import("./history");
  const { WebhookNotifier } = await import("./webhook");
  const { writePage } = await import("./rode-battery-page");
  const geometry = (await import("../config/geometry.json")).default as unknown as Geometry;
  const thresholds = (await import("../config/thresholds.json")).default as unknown as Thresholds;
  const runtime = (await import("../config/runtime.json")).default as any;

  const history = new MicHistory(runtime.history.capacity);
  const notifier = new WebhookNotifier({
    url: runtime.webhook.url,
    lowTrigger: thresholds.fill.lowTrigger,
    rearm: thresholds.fill.rearm,
    confirmReads: runtime.webhook.confirmReads,
  });

  const deps: SchedulerDeps = {
    captureConfig: runtime.capture,
    geometry,
    thresholds,
    poll: runtime.poll,
    notifier,
    lowTrigger: thresholds.fill.lowTrigger,
    history,
    renderPage: async (state) => {
      const out = await writePage(state, runtime.page.outputPath);
      if (process.env.VERBOSE) console.log(`[page] ${out}`);
    },
  };

  const once = process.argv.includes("--once");
  if (once) {
    const r = await runCycle(deps);
    console.log(JSON.stringify(r, null, 2));
  } else {
    console.log("rode-battery scheduler starting…");
    await runLoop(deps);
  }
}
