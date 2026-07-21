# rode-battery

Low-memory macOS tool that watches **Wireless GO II** mic battery in the RØDE
Connect app — which exposes power **only visually** — reads the battery pill by
pixel, fires a **webhook at ≤20%**, and publishes a **Pulse page**.

There is no RØDE API for transmitter battery on the desktop app. The only place
the level exists is the little battery glyph drawn under each connected channel
tile. So we capture that window, read the pill deterministically, and alert.

---

## Architecture

```
 ┌────────────────────┐   base64 PNG (stdout JSON)   ┌──────────────────────────┐
 │ Swift capture bin  │ ───────────────────────────► │ bun/TS pipeline          │
 │ (ScreenCaptureKit) │                              │                          │
 │ window-scoped grab │   distinct states:           │  png.ts   decode RGBA    │
 │ of "RODE Connect"  │   ok / permission-denied /   │  reader.ts pixel read    │
 │                    │   app-not-running /          │  history.ts ring buffer  │
 │ THE permission     │   window-missing /           │  webhook.ts falling-edge │
 │ target (Screen Rec)│   read-error                 │  scheduler.ts adaptive   │
 └────────────────────┘                              │  rode-battery-page.ts    │
                                                      └───────────┬──────────────┘
                                                                  │
                          webhook POST {mic,level,ts} ◄───────────┤
                          ~/pulse-pages/rode-battery/index.html ◄──┘
                                    (served at :31337/rode-battery/)

 launchd  com.trillium.rode-battery  (RunAtLoad, KeepAlive) runs the scheduler.
```

**Design split:** the Swift binary does capture *only* — it emits a PNG and never
interprets pixels. All battery logic lives in TypeScript so it is testable
offline against fixtures, and the live path is byte-identical to the fixture
path. Non-ok capture states are always distinct — **never a false 0%**.

### Components

| Path | Role |
|------|------|
| `capture/Sources/rode-capture/main.swift` | ScreenCaptureKit window-scoped capture of the RØDE Connect window → base64 PNG on stdout. `--list` dumps on-screen window owner names for debugging. |
| `src/png.ts` | Dependency-free PNG decoder (8-bit, RGB/RGBA, non-interlaced) → RGBA raster. Uses Bun's built-in zlib. |
| `src/reader.ts` | Deterministic pixel reader. Connected-vs-disconnected first, then fill-width + hue. |
| `config/geometry.json` | Channel & pill rects as **fractions** of the window bounds (never absolute px). |
| `config/thresholds.json` | All reader thresholds (hue bands, fill saturation, low trigger). **Calibration is a data change.** |
| `src/history.ts` | Per-mic ring buffer for the sparkline. |
| `src/webhook.ts` | Falling-edge webhook: fires once on ok→low, re-arms at ≥25% (hysteresis), N-consecutive-read anti-flap. |
| `src/capture.ts` | Bridge: `mode:"binary"` (spawn Swift) or `mode:"fixture"` (static PNG, offline). |
| `src/scheduler.ts` | Adaptive poll loop + entrypoint. Ties capture → read → history → webhook → page. |
| `src/rode-battery-page.ts` | Self-contained dark-theme HTML → `~/pulse-pages/rode-battery/index.html`. |
| `deploy/` | launchd plist + `install.sh` / `teardown.sh`. |

---

## How the pixel reader works

The battery glyph is the classic icon: a grey rounded-rect **outline**, a
colored **fill** inside, and a terminal **nub** on the right.

1. **Connected vs disconnected — FIRST.** A connected channel draws a *colored*
   pill fill; a disconnected channel shows only a grey USB icon. The reliable
   signal is the count of **saturated "lit fill" pixels** inside the pill rect:
   connected pills yield hundreds-to-thousands, disconnected yield ~0. (Grey
   *outline* count is **not** reliable — the disconnected USB glyph produces
   lots of grey pixels of its own; this was the key calibration lesson.)
2. **Fill-width → percent.** On connected channels, scan the pill's center rows
   and count contiguous lit pixels from the left inner edge vs the inner width →
   0–100%.
3. **Hue → color.** Median HSV hue of the lit pixels: green ~75–170°, amber
   ~18–75°, red <18° or >340°.
4. **Low trigger** at fill ≤ 0.20 **or** hue left green (both wired via config).

Rects are fractions of the live `kCGWindowBounds`, so the reader survives window
resize and retina scaling.

---

## Running

```bash
bun install                     # (no runtime deps; sets up bun-types)

# One capture cycle against the default fixture, print JSON + write the page:
bun run src/scheduler.ts --once

# Read any PNG (fixture or a saved live frame) through the reader:
bun run src/read-fixture.ts fixtures/6.png

# Long-running scheduler (what launchd runs):
bun run src/scheduler.ts

bun test                        # 30 tests
```

Configure capture mode, webhook URL, and poll cadence in `config/runtime.json`:

```jsonc
{
  "webhook": { "url": "https://your.hook/endpoint", "confirmReads": 2 },
  "capture": { "mode": "binary" | "fixture", ... },
  "poll": { "highMs": 300000, "midMs": 90000, "lowMs": 30000, ... }
}
```

Adaptive poll: >50% → 5 min, 25–50% → 90 s, <25% → 30 s, disconnected/error → 5 min.

---

## Screen-Recording permission (one-time, required for live capture)

The Swift binary is the **only** component that needs the grant.

1. Build it: `cd capture && swift build -c release`
2. Run it once so macOS registers it:
   `./capture/.build/release/rode-capture`
   - If Screen Recording isn't granted it prints
     `{"status":"permission-denied", ...}` — that's expected the first time.
3. Grant it: **System Settings → Privacy & Security → Screen Recording** → add /
   enable `rode-capture`. (You may need to drag the binary in via `+`.)
4. Re-run — it should now emit `{"status":"ok","pngBase64":"…"}`.

`install.sh` builds the binary and prints these steps at the end. The grant
persists across reinstalls; `teardown.sh` leaves it in place.

---

## Deploy (launchd)

```bash
bash deploy/install.sh     # builds Swift, installs + bootstraps the agent
bash deploy/teardown.sh    # boots out + removes the agent
```

`com.trillium.rode-battery` runs with `RunAtLoad` + `KeepAlive`. Logs land in
`state/rode-battery.{out,err}.log`. Page: <http://localhost:31337/rode-battery/>.

---

## Calibration

All tunables live in `config/thresholds.json` and `config/geometry.json` — **no
code change** needed to recalibrate.

- **Geometry** (`geometry.json`) is derived from the 1980×1058 fixtures (2× retina
  of ~990×529 logical). The five channels are Virtual, System, TX1, TX2, Sounds;
  only TX1/TX2 carry a pill. Pill rects were measured empirically from the green
  pill band (fractions y≈0.434–0.458, pill width fraction ≈0.030).
- **If RØDE changes the layout** (app update, different window size): re-measure
  the pill fractions. Capture a live frame (`rode-capture` → decode the base64),
  then use `bun run src/read-fixture.ts <frame.png>` and adjust `pillRect`
  fractions until connected/disconnected and percent read correctly.
- **Amber/red thresholds** (`thresholds.json → hue`) are set from the green
  fixtures plus the RØDE tile colors. **No amber or red battery sample existed**
  when this was built — see below. When you get a real low-battery frame, drop it
  in `fixtures/`, add an assertion in `reader.test.ts`, and nudge the hue bands.

---

## What is fixture-tested vs what needs live verification

**Fixture-tested (offline, 30 passing tests):**
- PNG decode of real RØDE Connect screenshots (1980×1058 RGBA).
- Connected-vs-disconnected detection on all three fixtures (6, 7, 8).
- Fill-width percent: fixture 6 TX2 reads **69% green** (charged); fixture 7 TX1
  reads **7% green** (a genuine near-empty pill — see note); fixture 8 both
  disconnected with **no false 0%**.
- Hue → color classification (green / amber / red).
- Webhook falling-edge, hysteresis re-arm, N-consecutive anti-flap, disconnect
  reset, per-mic independence.
- Adaptive poll interval selection.
- Full pipeline via `runCycle` against a fixture (capture → read → history →
  webhook → page).
- Pulse page HTML: mic cards, connection state, low percent, no false 0% for
  disconnected, distinct permission/error banner, dark-theme tokens, sparkline.
  **Verified rendering live** at `:31337/rode-battery/` via Interceptor.
- Swift binary **compiles clean** (`swift build -c release`), emits correct
  distinct `permission-denied` state, and its `--list` mode confirmed the exact
  window owner string is **`RODE Connect`** (no diacritic). The Swift→TS bridge
  was verified end-to-end (permission-denied propagates as a distinct reading).

**Needs live verification (requires RØDE Connect running + Screen-Recording grant):**
- The actual `SCScreenshotManager` capture of the live window and that the
  captured PNG's pill geometry matches the fixture-derived fractions at the live
  window size (should, since rects are fractional — but confirm once).
- Real webhook delivery to a live endpoint.
- **Amber and red calibration:** no amber/red battery sample exists. The green
  fixtures + tile colors set the hue bands, but the exact amber/red battery-pill
  hues in RØDE Connect are unconfirmed. Capture a low-battery frame to finalize.

> **Note on fixture 7:** the prompt expected fixtures 6 and 7 to both read as
> "high/charged." The pixels disagree — fixture 7's TX1 pill is *green-colored*
> but only ~7% filled (a thin sliver at the left edge). The reader reports the
> truth: color and fill-level are independent signals. Fixture 7 is effectively
> the low-battery sample the prompt thought didn't exist, and the ≤20% trigger
> would fire on it. This is correct behavior.
