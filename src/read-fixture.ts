// CLI helper: run the deterministic reader against a PNG (fixture or a live
// capture frame) and print JSON. Lets you calibrate offline without any live
// screen capture.
//
//   bun run src/read-fixture.ts fixtures/6.png

import { decodePngFile } from "./png";
import { readBatteries, type Thresholds } from "./reader";
import type { Geometry } from "./types";
import geometryJson from "../config/geometry.json";
import thresholdsJson from "../config/thresholds.json";

const path = process.argv[2];
if (!path) {
  console.error("usage: bun run src/read-fixture.ts <path-to-png>");
  process.exit(2);
}

const geometry = geometryJson as unknown as Geometry;
const thresholds = thresholdsJson as unknown as Thresholds;

const ras = await decodePngFile(path);
const readings = readBatteries(ras, geometry, thresholds);
console.log(JSON.stringify({ path, width: ras.width, height: ras.height, readings }, null, 2));
