// Fixed-size ring buffer of per-mic readings for the sparkline / history.

import type { ChannelReading } from "./types";

export interface HistorySample {
  ts: string;
  pct: number | null;
  connected: boolean;
  color: string;
}

export class RingBuffer<T> {
  private buf: T[] = [];
  constructor(private readonly cap: number) {}

  push(item: T): void {
    this.buf.push(item);
    if (this.buf.length > this.cap) this.buf.shift();
  }

  values(): T[] {
    return this.buf.slice();
  }

  get length(): number {
    return this.buf.length;
  }

  last(): T | undefined {
    return this.buf[this.buf.length - 1];
  }
}

/** Per-mic history keyed by mic id. */
export class MicHistory {
  private map = new Map<string, RingBuffer<HistorySample>>();
  constructor(private readonly cap: number) {}

  record(ts: string, readings: ChannelReading[]): void {
    for (const r of readings) {
      let rb = this.map.get(r.mic);
      if (!rb) {
        rb = new RingBuffer<HistorySample>(this.cap);
        this.map.set(r.mic, rb);
      }
      rb.push({ ts, pct: r.pct, connected: r.connected, color: r.color });
    }
  }

  samples(mic: string): HistorySample[] {
    return this.map.get(mic)?.values() ?? [];
  }

  mics(): string[] {
    return [...this.map.keys()];
  }
}
