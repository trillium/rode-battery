import { test, expect, describe } from "bun:test";
import { decodePngFile } from "./png";
import { readBatteries, rgbToHsv, classifyColor, type Thresholds } from "./reader";
import type { Geometry } from "./types";
import geometryJson from "../config/geometry.json";
import thresholdsJson from "../config/thresholds.json";

const geometry = geometryJson as unknown as Geometry;
const thresholds = thresholdsJson as unknown as Thresholds;

const fx = (n: number) => new URL(`../fixtures/${n}.png`, import.meta.url).pathname;

function byMic(readings: ReturnType<typeof readBatteries>) {
  return Object.fromEntries(readings.map((r) => [r.mic, r]));
}

describe("PNG decoder", () => {
  test("decodes an RGBA fixture to the right dimensions", async () => {
    const ras = await decodePngFile(fx(6));
    expect(ras.width).toBe(1980);
    expect(ras.height).toBe(1058);
    expect(ras.data.length).toBe(1980 * 1058 * 4);
  });
});

describe("HSV helpers", () => {
  test("pure green classifies as green", () => {
    const { h } = rgbToHsv({ r: 127, g: 199, b: 129 });
    expect(classifyColor(h, thresholds)).toBe("green");
  });
  test("orange/amber classifies as amber", () => {
    const { h } = rgbToHsv({ r: 240, g: 136, b: 62 });
    expect(classifyColor(h, thresholds)).toBe("amber");
  });
  test("red classifies as red", () => {
    const { h } = rgbToHsv({ r: 230, g: 40, b: 40 });
    expect(classifyColor(h, thresholds)).toBe("red");
  });
});

describe("fixture 6: TX2 connected, TX1 disconnected", () => {
  test("connection states", async () => {
    const r = byMic(readBatteries(await decodePngFile(fx(6)), geometry, thresholds));
    expect(r.tx2.connected).toBe(true);
    expect(r.tx1.connected).toBe(false);
    expect(r.tx1.pct).toBeNull();
  });
  test("TX2 green pill reads as a real fill", async () => {
    const r = byMic(readBatteries(await decodePngFile(fx(6)), geometry, thresholds));
    expect(r.tx2.color).toBe("green");
    expect(r.tx2.pct).not.toBeNull();
    // High/charged: fill should be a substantial fraction.
    expect(r.tx2.pct!).toBeGreaterThan(40);
  });
});

describe("fixture 7: TX1 connected, TX2 disconnected", () => {
  test("connection states", async () => {
    const r = byMic(readBatteries(await decodePngFile(fx(7)), geometry, thresholds));
    expect(r.tx1.connected).toBe(true);
    expect(r.tx2.connected).toBe(false);
    expect(r.tx2.pct).toBeNull();
  });
  test("TX1 pill color is green", async () => {
    const r = byMic(readBatteries(await decodePngFile(fx(7)), geometry, thresholds));
    expect(r.tx1.color).toBe("green");
    expect(r.tx1.pct).not.toBeNull();
  });
});

describe("fixture 8: both disconnected", () => {
  test("neither channel connected, no false 0%", async () => {
    const r = byMic(readBatteries(await decodePngFile(fx(8)), geometry, thresholds));
    expect(r.tx1.connected).toBe(false);
    expect(r.tx2.connected).toBe(false);
    expect(r.tx1.pct).toBeNull();
    expect(r.tx2.pct).toBeNull();
  });
});
