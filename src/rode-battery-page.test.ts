import { test, expect, describe } from "bun:test";
import { renderHtml } from "./rode-battery-page";
import { MicHistory } from "./history";
import type { SchedulerState } from "./scheduler";
import type { CaptureReading } from "./types";

function stateFor(reading: CaptureReading, record = true): SchedulerState {
  const history = new MicHistory(20);
  if (record && reading.status === "ok" && reading.channels) {
    // seed a couple of history points for the sparkline
    history.record(reading.ts, reading.channels);
    history.record(reading.ts, reading.channels);
  }
  return { latest: reading, history, lastAlerts: {} };
}

describe("page render — ok", () => {
  const reading: CaptureReading = {
    status: "ok",
    ts: "2026-07-21T10:00:00.000Z",
    channels: [
      { mic: "tx1", label: "Wireless GO II TX1", connected: true, pct: 7, color: "green", confidence: 1 },
      { mic: "tx2", label: "Wireless GO II TX2", connected: false, pct: null, color: "unknown", confidence: 0.9 },
    ],
  };
  const html = renderHtml(stateFor(reading));

  test("is a self-contained document with no external assets", () => {
    expect(html).toContain("<!doctype html>");
    expect(html).not.toMatch(/<link[^>]+href=["']http/);
    expect(html).not.toMatch(/<script[^>]+src=/);
  });
  test("shows both mics with connection state", () => {
    expect(html).toContain("Wireless GO II TX1");
    expect(html).toContain("Wireless GO II TX2");
    expect(html).toContain("connected");
    expect(html).toContain("disconnected");
  });
  test("shows the low percent and no false 0 for disconnected", () => {
    expect(html).toContain("7%");
    // disconnected mic shows em dash, not 0%
    expect(html).toContain("—");
  });
  test("uses dark theme tokens", () => {
    expect(html).toContain("#0d1117");
    expect(html).toContain("#3fb950");
    expect(html).toContain("#ff6b6b");
  });
  test("renders a sparkline svg", () => {
    expect(html).toContain("<svg");
  });
});

describe("page render — permission needed", () => {
  const reading: CaptureReading = {
    status: "permission-denied",
    ts: "2026-07-21T10:00:00.000Z",
    detail: "SCShareableContent empty",
  };
  const html = renderHtml(stateFor(reading));
  test("shows a distinct can't-read banner", () => {
    expect(html).toContain("Can't read RØDE Connect");
    expect(html).toContain("Screen-Recording permission needed");
    expect(html).toContain("banner perm");
  });
});

describe("page render — app not running", () => {
  const html = renderHtml(stateFor({ status: "app-not-running", ts: "2026-07-21T10:00:00.000Z" }));
  test("shows the not-running message", () => {
    expect(html).toContain("RØDE Connect is not running");
  });
});
