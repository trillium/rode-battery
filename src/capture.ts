// Capture bridge: obtain a battery reading either from the Swift capture binary
// (live) or from a fixture PNG (offline pipeline testing / mock).
//
// The Swift binary is the ONE Screen-Recording-permission target. It emits, on
// stdout, a single JSON object:
//   { "status": "ok", "pngBase64": "<base64 RGBA PNG of the window>" }
//   { "status": "permission-denied" | "app-not-running" | "window-missing" | "read-error", "detail": "..." }
// The TS layer decodes the PNG and runs the deterministic reader, so ALL pixel
// logic is testable offline and identical between live and fixture paths.

import { decodePng, decodePngFile } from "./png";
import { readBatteries, type Thresholds } from "./reader";
import type { CaptureReading, CaptureStatus, Geometry, Raster } from "./types";

export interface CaptureConfig {
  mode: "binary" | "fixture";
  binaryPath: string;
  fixturePath: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

async function rasterFromBinary(binaryPath: string): Promise<
  | { status: "ok"; raster: Raster }
  | { status: Exclude<CaptureStatus, "ok">; detail?: string }
> {
  const proc = Bun.spawn([binaryPath], { stdout: "pipe", stderr: "pipe" });
  const out = await new Response(proc.stdout).text();
  await proc.exited;
  let parsed: { status: CaptureStatus; pngBase64?: string; detail?: string };
  try {
    parsed = JSON.parse(out.trim());
  } catch {
    return { status: "read-error", detail: `unparseable capture output: ${out.slice(0, 200)}` };
  }
  if (parsed.status !== "ok" || !parsed.pngBase64) {
    return { status: (parsed.status as Exclude<CaptureStatus, "ok">) ?? "read-error", detail: parsed.detail };
  }
  try {
    const bytes = Uint8Array.from(atob(parsed.pngBase64), (c) => c.charCodeAt(0));
    return { status: "ok", raster: decodePng(bytes) };
  } catch (err) {
    return { status: "read-error", detail: `png decode failed: ${err}` };
  }
}

/** Capture one reading. Never throws; returns a CaptureReading with a status. */
export async function capture(
  cfg: CaptureConfig,
  geometry: Geometry,
  thresholds: Thresholds,
): Promise<CaptureReading> {
  const ts = nowIso();
  try {
    let raster: Raster;
    if (cfg.mode === "fixture") {
      raster = await decodePngFile(cfg.fixturePath);
    } else {
      const res = await rasterFromBinary(cfg.binaryPath);
      if (res.status !== "ok") {
        return { status: res.status, ts, detail: res.detail };
      }
      raster = res.raster;
    }
    const channels = readBatteries(raster, geometry, thresholds);
    return { status: "ok", ts, channels };
  } catch (err) {
    return { status: "read-error", ts, detail: String(err) };
  }
}
