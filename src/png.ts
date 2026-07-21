// Minimal, dependency-free PNG decoder.
//
// Supports the format the RODE Connect fixtures use and that the Swift capture
// binary emits: 8-bit, non-interlaced, color type 2 (RGB) or 6 (RGBA).
// Anything else throws a clear error rather than silently mis-reading pixels
// (never a false 0%). Inflate uses Bun's built-in zlib (node:zlib).

import { inflateSync } from "node:zlib";
import type { Raster } from "./types";

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePng(bytes: Uint8Array): Raster {
  for (let i = 0; i < PNG_SIG.length; i++) {
    if (bytes[i] !== PNG_SIG[i]) throw new Error("not a PNG (bad signature)");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat: Uint8Array[] = [];

  while (off < bytes.length) {
    const len = view.getUint32(off);
    const type = String.fromCharCode(
      bytes[off + 4],
      bytes[off + 5],
      bytes[off + 6],
      bytes[off + 7],
    );
    const dataStart = off + 8;

    if (type === "IHDR") {
      width = view.getUint32(dataStart);
      height = view.getUint32(dataStart + 4);
      bitDepth = bytes[dataStart + 8];
      colorType = bytes[dataStart + 9];
      interlace = bytes[dataStart + 12];
    } else if (type === "IDAT") {
      idat.push(bytes.subarray(dataStart, dataStart + len));
    } else if (type === "IEND") {
      break;
    }
    off = dataStart + len + 4; // +4 CRC
  }

  if (bitDepth !== 8) throw new Error(`unsupported PNG bit depth ${bitDepth} (need 8)`);
  if (interlace !== 0) throw new Error("interlaced PNG not supported");
  if (colorType !== 2 && colorType !== 6) {
    throw new Error(`unsupported PNG color type ${colorType} (need 2 RGB or 6 RGBA)`);
  }

  const channels = colorType === 6 ? 4 : 3;
  const bpp = channels; // bytes per pixel at 8-bit
  const stride = width * bpp;

  // Concatenate IDAT and inflate.
  let total = 0;
  for (const c of idat) total += c.length;
  const comp = new Uint8Array(total);
  let p = 0;
  for (const c of idat) {
    comp.set(c, p);
    p += c.length;
  }
  const raw = new Uint8Array(inflateSync(comp));

  // Unfilter into RGBA output.
  const out = new Uint8Array(width * height * 4);
  const line = new Uint8Array(stride);
  let prev = new Uint8Array(stride);
  let src = 0;

  for (let y = 0; y < height; y++) {
    const filter = raw[src++];
    for (let x = 0; x < stride; x++) {
      const rawByte = raw[src++];
      const a = x >= bpp ? line[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let val: number;
      switch (filter) {
        case 0:
          val = rawByte;
          break;
        case 1:
          val = rawByte + a;
          break;
        case 2:
          val = rawByte + b;
          break;
        case 3:
          val = rawByte + ((a + b) >> 1);
          break;
        case 4:
          val = rawByte + paeth(a, b, c);
          break;
        default:
          throw new Error(`unsupported PNG filter ${filter}`);
      }
      line[x] = val & 0xff;
    }

    // Expand line into RGBA out row.
    const rowBase = y * width * 4;
    for (let x = 0; x < width; x++) {
      const si = x * bpp;
      const di = rowBase + x * 4;
      out[di] = line[si];
      out[di + 1] = line[si + 1];
      out[di + 2] = line[si + 2];
      out[di + 3] = channels === 4 ? line[si + 3] : 255;
    }

    const tmp = prev;
    prev = line.slice();
    void tmp;
  }

  return { width, height, data: out };
}

/** Decode a PNG file from disk. */
export async function decodePngFile(path: string): Promise<Raster> {
  const bytes = new Uint8Array(await Bun.file(path).arrayBuffer());
  return decodePng(bytes);
}
