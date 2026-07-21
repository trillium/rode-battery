// Pulse page generator: renders a self-contained static HTML dashboard to
// ~/pulse-pages/rode-battery/index.html (served at :31337/rode-battery/, no
// restart). Read-only. No external assets — all CSS inline.

import { homedir } from "node:os";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { HistorySample, MicHistory } from "./history";
import type { CaptureReading, CaptureStatus } from "./types";
import type { SchedulerState } from "./scheduler";

const THEME = {
  bg: "#0d1117",
  panel: "#161b22",
  line: "#2a313c",
  go: "#3fb950",
  warn: "#f0883e",
  red: "#ff6b6b",
};

const STATUS_TEXT: Record<CaptureStatus, string> = {
  ok: "OK",
  "permission-denied": "Screen-Recording permission needed",
  "app-not-running": "RØDE Connect is not running",
  "window-missing": "RØDE Connect window not found",
  "read-error": "Capture read error",
};

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

function levelColor(pct: number | null, color: string): string {
  if (pct === null) return THEME.line;
  if (pct <= 20 || color === "red") return THEME.red;
  if (pct <= 40 || color === "amber") return THEME.warn;
  return THEME.go;
}

/** Tiny inline SVG sparkline from a mic's pct history. */
function sparkline(samples: HistorySample[]): string {
  const pts = samples.filter((s) => s.pct !== null) as (HistorySample & { pct: number })[];
  if (pts.length < 2) return `<span class="muted">no history yet</span>`;
  const w = 220;
  const h = 40;
  const n = pts.length;
  const path = pts
    .map((s, i) => {
      const x = (i / (n - 1)) * w;
      const y = h - (s.pct / 100) * h;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const last = pts[pts.length - 1];
  const stroke = levelColor(last.pct, last.color);
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="none" role="img" aria-label="battery history">
    <line x1="0" y1="${h - (0.2 * h)}" x2="${w}" y2="${h - (0.2 * h)}" stroke="${THEME.line}" stroke-dasharray="3 3"/>
    <path d="${path}" fill="none" stroke="${stroke}" stroke-width="2"/>
  </svg>`;
}

function micCard(
  mic: string,
  label: string,
  connected: boolean,
  pct: number | null,
  color: string,
  samples: HistorySample[],
  lastAlert: string | null,
): string {
  const c = levelColor(pct, color);
  const pctText = connected && pct !== null ? `${pct}%` : "—";
  const stateText = connected ? "connected" : "disconnected";
  const barW = connected && pct !== null ? Math.max(2, Math.min(100, pct)) : 0;
  return `<article class="card">
    <header class="card-head">
      <span class="pill" style="background:${connected ? c : THEME.line}"></span>
      <h2>${esc(label || mic)}</h2>
      <span class="state ${connected ? "on" : "off"}">${stateText}</span>
    </header>
    <div class="level">
      <span class="pct" style="color:${connected ? c : THEME.line}">${pctText}</span>
      <div class="bar"><i style="width:${barW}%;background:${c}"></i></div>
    </div>
    <div class="spark">${sparkline(samples)}</div>
    <footer class="meta">
      <span>${connected ? esc(color) : "—"}</span>
      <span>${lastAlert ? `last alert ${esc(lastAlert.replace("T", " ").slice(0, 19))}` : "no alerts"}</span>
    </footer>
  </article>`;
}

export function renderHtml(state: SchedulerState): string {
  const reading: CaptureReading | null = state.latest;
  const status: CaptureStatus = reading?.status ?? "read-error";
  const ok = status === "ok";
  const updated = reading?.ts ? reading.ts.replace("T", " ").slice(0, 19) : "—";

  let body: string;
  if (!ok) {
    body = `<div class="banner ${status === "permission-denied" ? "perm" : "err"}">
      <strong>Can't read RØDE Connect.</strong>
      <span>${esc(STATUS_TEXT[status])}${reading?.detail ? " — " + esc(reading.detail) : ""}</span>
    </div>`;
    // Still show last-known cards from history if any.
    const cards = state.history.mics().map((mic) => {
      const s = state.history.samples(mic);
      const last = s[s.length - 1];
      return micCard(mic, mic, false, last?.pct ?? null, last?.color ?? "unknown", s, state.lastAlerts[mic] ?? null);
    });
    if (cards.length) body += `<div class="grid">${cards.join("")}</div>`;
  } else {
    const cards = (reading!.channels ?? []).map((ch) =>
      micCard(ch.mic, ch.label, ch.connected, ch.pct, ch.color, state.history.samples(ch.mic), state.lastAlerts[ch.mic] ?? null),
    );
    body = `<div class="grid">${cards.join("")}</div>`;
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>RØDE Battery</title>
<style>
  :root{--bg:${THEME.bg};--panel:${THEME.panel};--line:${THEME.line};--go:${THEME.go};--warn:${THEME.warn};--red:${THEME.red}}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:#e6edf3;font:14px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:20px}
  h1{font-size:18px;margin:0 0 2px}
  .sub{color:#8b949e;font-size:12px;margin-bottom:16px}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px}
  .card-head{display:flex;align-items:center;gap:8px;margin-bottom:10px}
  .card-head h2{font-size:14px;margin:0;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .pill{width:12px;height:12px;border-radius:50%;flex:0 0 auto}
  .state{font-size:11px;text-transform:uppercase;letter-spacing:.04em}
  .state.on{color:var(--go)} .state.off{color:#6e7681}
  .level{display:flex;align-items:center;gap:10px;margin:6px 0 10px}
  .pct{font-size:28px;font-weight:700;min-width:70px}
  .bar{flex:1;height:8px;background:var(--bg);border:1px solid var(--line);border-radius:5px;overflow:hidden}
  .bar i{display:block;height:100%}
  .spark{margin:6px 0;height:40px}
  .spark svg{width:100%;height:40px}
  .meta{display:flex;justify-content:space-between;color:#8b949e;font-size:11px}
  .muted{color:#6e7681;font-size:11px}
  .banner{border-radius:10px;padding:14px;margin-bottom:16px;display:flex;flex-direction:column;gap:4px}
  .banner.perm{background:rgba(240,136,62,.12);border:1px solid var(--warn)}
  .banner.err{background:rgba(255,107,107,.10);border:1px solid var(--red)}
  .banner strong{color:#e6edf3}
  .banner span{color:#8b949e;font-size:12px}
</style>
</head>
<body>
  <h1>RØDE Battery</h1>
  <div class="sub">Wireless GO II · updated ${esc(updated)} · alert ≤20%</div>
  ${body}
</body>
</html>`;
}

/** Resolve ~ and write the page. */
export async function writePage(state: SchedulerState, outputPath: string): Promise<string> {
  const resolved = outputPath.startsWith("~/") ? outputPath.replace(/^~/, homedir()) : outputPath;
  await mkdir(dirname(resolved), { recursive: true });
  await Bun.write(resolved, renderHtml(state));
  return resolved;
}
