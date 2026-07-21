// Deterministic pixel reader for RODE Connect battery pills.
//
// Given a decoded raster + geometry (fractions of window bounds) + thresholds,
// it produces a ChannelReading per battery channel:
//   1. Detect connected vs disconnected FIRST (pill outline present + tile color).
//   2. Only on connected channels, measure fill-width (0..100%) and hue (color).
//
// All magic numbers live in config/thresholds.json — calibration is a data change.

import type {
  ChannelGeometry,
  ChannelReading,
  Geometry,
  PillColor,
  Raster,
} from "./types";

export interface Thresholds {
  outline: { minChannel: number; maxChannel: number; maxChannelSpread: number };
  fill: {
    minBrightness: number;
    minSaturation: number;
    lowTrigger: number;
    rearm: number;
  };
  hue: {
    greenMinDeg: number;
    greenMaxDeg: number;
    amberMinDeg: number;
    amberMaxDeg: number;
    redMaxDeg: number;
    redWrapMinDeg: number;
  };
  connected: { minLitPixels: number };
  confidence: { scanRows: number };
}

interface RGB {
  r: number;
  g: number;
  b: number;
}

function px(ras: Raster, x: number, y: number): RGB {
  const xi = Math.max(0, Math.min(ras.width - 1, Math.round(x)));
  const yi = Math.max(0, Math.min(ras.height - 1, Math.round(y)));
  const i = (yi * ras.width + xi) * 4;
  return { r: ras.data[i], g: ras.data[i + 1], b: ras.data[i + 2] };
}

/** HSV — h in degrees [0,360), s and v in [0,1]. */
export function rgbToHsv({ r, g, b }: RGB): { h: number; s: number; v: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

function isOutlinePixel(c: RGB, t: Thresholds): boolean {
  const max = Math.max(c.r, c.g, c.b);
  const min = Math.min(c.r, c.g, c.b);
  return (
    min >= t.outline.minChannel &&
    max <= t.outline.maxChannel &&
    max - min <= t.outline.maxChannelSpread
  );
}

/** A "lit fill" pixel: colored and bright, distinct from the dark inner bg. */
function isFillPixel(c: RGB, t: Thresholds): boolean {
  const { s, v } = rgbToHsv(c);
  return v * 255 >= t.fill.minBrightness && s >= t.fill.minSaturation;
}

export function classifyColor(hDeg: number, t: Thresholds): PillColor {
  const h = t.hue;
  if (hDeg >= h.greenMinDeg && hDeg <= h.greenMaxDeg) return "green";
  if (hDeg >= h.amberMinDeg && hDeg <= h.amberMaxDeg) return "amber";
  if (hDeg <= h.redMaxDeg || hDeg >= h.redWrapMinDeg) return "red";
  return "unknown";
}

function toPxRect(
  ras: Raster,
  rect: { x: number; y: number; w: number; h: number },
) {
  return {
    x0: rect.x * ras.width,
    y0: rect.y * ras.height,
    x1: (rect.x + rect.w) * ras.width,
    y1: (rect.y + rect.h) * ras.height,
  };
}

function readChannel(
  ras: Raster,
  ch: ChannelGeometry,
  t: Thresholds,
): ChannelReading {
  const base: ChannelReading = {
    mic: ch.id,
    label: ch.label,
    connected: false,
    pct: null,
    color: "unknown",
    confidence: 0,
  };

  if (!ch.hasBattery || !ch.pillRect) return base;

  const pill = toPxRect(ras, ch.pillRect);
  const pillH = pill.y1 - pill.y0;

  // --- Step 1: connected vs disconnected -------------------------------
  // A connected channel draws a COLORED battery pill fill; a disconnected
  // channel shows only a grey USB icon (no colored fill). So the reliable
  // signal is the count of saturated "lit fill" pixels inside the pill rect.
  // Grey-outline count is NOT reliable — the disconnected USB glyph produces
  // many grey pixels of its own.
  let litCount = 0;
  for (let y = pill.y0; y < pill.y1; y++) {
    for (let x = pill.x0; x < pill.x1; x++) {
      if (isFillPixel(px(ras, x, y), t)) litCount++;
    }
  }

  const connected = litCount >= t.connected.minLitPixels;
  if (!connected) return { ...base, connected: false, confidence: 0.9 };

  // --- Step 2: measure fill on connected channels ----------------------
  // The pill rect spans the pill body. Establish the inner horizontal span
  // from the outline on the center row when possible; otherwise use the rect
  // edges. Fill % = contiguous lit width from the left inner edge.
  const cy = (pill.y0 + pill.y1) / 2;
  const rows = t.confidence.scanRows;

  let outlineXs: number[] = [];
  for (let x = pill.x0; x <= pill.x1; x++) {
    if (isOutlinePixel(px(ras, x, cy), t)) outlineXs.push(x);
  }
  let innerL: number;
  let innerR: number;
  if (outlineXs.length >= 2) {
    innerL = outlineXs[0] + 2;
    innerR = outlineXs[outlineXs.length - 1] - 2;
  } else {
    innerL = pill.x0 + 1;
    innerR = pill.x1 - 1;
  }
  const innerW = Math.max(1, innerR - innerL);

  // For each scan row, count contiguous lit fill from the left edge.
  const fills: number[] = [];
  const hues: number[] = [];
  const bandHalf = Math.max(1, Math.floor(pillH / 2));
  for (let r = 0; r < rows; r++) {
    const y = cy + ((r - (rows - 1) / 2) / Math.max(1, rows - 1)) * bandHalf;
    let lit = 0;
    let broke = false;
    for (let x = innerL; x <= innerR && !broke; x++) {
      const c = px(ras, x, y);
      if (isFillPixel(c, t)) {
        lit = x - innerL + 1;
        hues.push(rgbToHsv(c).h);
      } else if (lit > 0) {
        const cNext = px(ras, x + 1, y);
        if (!isFillPixel(cNext, t)) broke = true;
      }
    }
    fills.push(Math.min(1, lit / innerW));
  }

  fills.sort((a, b) => a - b);
  const medianFill = fills[Math.floor(fills.length / 2)];
  const pct = Math.round(medianFill * 100);

  // Median hue for color classification.
  let color: PillColor = "unknown";
  if (hues.length > 0) {
    hues.sort((a, b) => a - b);
    const medHue = hues[Math.floor(hues.length / 2)];
    color = classifyColor(medHue, t);
  }

  // Confidence: agreement across rows (low spread => high confidence).
  const spread = fills[fills.length - 1] - fills[0];
  const confidence = Math.max(0, Math.min(1, 1 - spread * 2));

  return { mic: ch.id, label: ch.label, connected: true, pct, color, confidence };
}

/** Read all battery channels from a decoded raster. */
export function readBatteries(
  ras: Raster,
  geometry: Geometry,
  thresholds: Thresholds,
): ChannelReading[] {
  return geometry.channels
    .filter((c) => c.hasBattery)
    .map((c) => readChannel(ras, c, thresholds));
}
