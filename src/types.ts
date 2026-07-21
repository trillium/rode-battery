// Shared types for the rode-battery pipeline.

/** Color classification of a battery pill fill. */
export type PillColor = "green" | "amber" | "red" | "unknown";

/** Distinct capture states — never conflate an error with a real 0%. */
export type CaptureStatus =
  | "ok" // frame captured and read
  | "permission-denied" // Screen-Recording TCC not granted
  | "app-not-running" // RODE Connect process absent
  | "window-missing" // app running but target window not found
  | "read-error"; // capture produced a frame we could not decode

/** Per-channel reading emitted by the deterministic reader. */
export interface ChannelReading {
  /** Channel id from geometry.json (e.g. "tx1", "tx2"). */
  mic: string;
  /** Human label. */
  label: string;
  /** Is a Wireless GO II transmitter connected to this channel? */
  connected: boolean;
  /** Battery percent 0..100, or null when disconnected / unreadable. */
  pct: number | null;
  /** Fill color classification. */
  color: PillColor;
  /** 0..1 confidence in the reading (row agreement + signal strength). */
  confidence: number;
}

/** A full capture reading across all battery channels. */
export interface CaptureReading {
  status: CaptureStatus;
  /** ISO timestamp. */
  ts: string;
  /** Only present when status === "ok". */
  channels?: ChannelReading[];
  /** Optional human-readable detail for non-ok states. */
  detail?: string;
}

/** RGBA raster returned by the PNG decoder. */
export interface Raster {
  width: number;
  height: number;
  /** Row-major RGBA, 4 bytes per pixel. */
  data: Uint8Array;
}

/** A rectangle expressed as fractions of the window bounds. */
export interface FracRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ChannelGeometry {
  id: string;
  label: string;
  hasBattery: boolean;
  tileRect: FracRect;
  pillRect?: FracRect;
}

export interface Geometry {
  channels: ChannelGeometry[];
}
