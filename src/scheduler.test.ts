import { test, expect, describe } from "bun:test";
import { nextIntervalMs, runCycle, type PollConfig, type SchedulerDeps } from "./scheduler";
import { MicHistory } from "./history";
import { WebhookNotifier } from "./webhook";
import type { CaptureReading, Geometry } from "./types";
import type { Thresholds } from "./reader";
import geometryJson from "../config/geometry.json";
import thresholdsJson from "../config/thresholds.json";

const poll: PollConfig = {
  highMs: 300000,
  midMs: 90000,
  lowMs: 30000,
  disconnectedMs: 300000,
  highAbovePct: 50,
  midAbovePct: 25,
};

function reading(channels: CaptureReading["channels"]): CaptureReading {
  return { status: "ok", ts: new Date().toISOString(), channels };
}

describe("adaptive interval", () => {
  test(">50% -> high", () => {
    expect(nextIntervalMs(reading([{ mic: "tx1", label: "", connected: true, pct: 80, color: "green", confidence: 1 }]), poll)).toBe(poll.highMs);
  });
  test("25-50% -> mid", () => {
    expect(nextIntervalMs(reading([{ mic: "tx1", label: "", connected: true, pct: 40, color: "green", confidence: 1 }]), poll)).toBe(poll.midMs);
  });
  test("<25% -> low", () => {
    expect(nextIntervalMs(reading([{ mic: "tx1", label: "", connected: true, pct: 10, color: "green", confidence: 1 }]), poll)).toBe(poll.lowMs);
  });
  test("uses lowest of multiple mics", () => {
    expect(nextIntervalMs(reading([
      { mic: "tx1", label: "", connected: true, pct: 90, color: "green", confidence: 1 },
      { mic: "tx2", label: "", connected: true, pct: 15, color: "green", confidence: 1 },
    ]), poll)).toBe(poll.lowMs);
  });
  test("disconnected -> disconnectedMs", () => {
    expect(nextIntervalMs(reading([{ mic: "tx1", label: "", connected: false, pct: null, color: "unknown", confidence: 0.9 }]), poll)).toBe(poll.disconnectedMs);
  });
  test("error status -> disconnectedMs", () => {
    expect(nextIntervalMs({ status: "permission-denied", ts: "" }, poll)).toBe(poll.disconnectedMs);
  });
});

describe("runCycle integration (fixture capture)", () => {
  test("captures fixture 7, records history, renders, and can alert on low", async () => {
    const rendered: unknown[] = [];
    const posts: string[] = [];
    const deps: SchedulerDeps = {
      captureConfig: {
        mode: "fixture",
        binaryPath: "",
        fixturePath: new URL("../fixtures/7.png", import.meta.url).pathname,
      },
      geometry: geometryJson as unknown as Geometry,
      thresholds: thresholdsJson as unknown as Thresholds,
      poll,
      notifier: new WebhookNotifier(
        { url: "http://t/hook", lowTrigger: 0.2, rearm: 0.25, confirmReads: 1 },
        async (_u, p) => { posts.push(p.mic); },
      ),
      lowTrigger: 0.2,
      history: new MicHistory(10),
      renderPage: (s) => { rendered.push(s); },
    };

    const r = await runCycle(deps);
    expect(r.status).toBe("ok");
    // fixture 7: tx1 connected at 7% (low), tx2 disconnected
    const tx1 = r.channels!.find((c) => c.mic === "tx1")!;
    expect(tx1.connected).toBe(true);
    expect(tx1.pct!).toBeLessThan(20);
    // low + confirmReads=1 -> alert fired
    expect(posts).toContain("tx1");
    expect(rendered.length).toBe(1);
    expect(deps.history.samples("tx1").length).toBe(1);
  });
});
