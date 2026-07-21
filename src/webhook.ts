// Falling-edge webhook with hysteresis + anti-flap.
//
// Per mic, an alert fires ONCE when the battery crosses DOWN through the low
// trigger (state ok -> low). It re-arms only when the level recovers to >= the
// rearm threshold (hysteresis), so a mic hovering at the boundary does not spam.
// An N-consecutive-reads confirmation guards against a single misread firing.

export type MicState = "ok" | "low";

export interface WebhookConfig {
  url: string | null;
  lowTrigger: number; // fraction, e.g. 0.20
  rearm: number; // fraction, e.g. 0.25
  confirmReads: number; // N consecutive low reads before firing
}

export interface AlertPayload {
  mic: string;
  level: number; // percent 0..100
  ts: string;
}

interface MicTracker {
  state: MicState;
  lowStreak: number;
  lastAlertTs: string | null;
}

export type PostFn = (url: string, payload: AlertPayload) => Promise<void>;

export const defaultPost: PostFn = async (url, payload) => {
  await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
};

export class WebhookNotifier {
  private trackers = new Map<string, MicTracker>();

  constructor(
    private readonly cfg: WebhookConfig,
    private readonly post: PostFn = defaultPost,
  ) {}

  private tracker(mic: string): MicTracker {
    let t = this.trackers.get(mic);
    if (!t) {
      t = { state: "ok", lowStreak: 0, lastAlertTs: null };
      this.trackers.set(mic, t);
    }
    return t;
  }

  lastAlert(mic: string): string | null {
    return this.trackers.get(mic)?.lastAlertTs ?? null;
  }

  /**
   * Feed one reading for a connected mic. pctFraction is 0..1.
   * Returns the AlertPayload if an alert fired this call, else null.
   * Disconnected mics should NOT be fed (or feed connected=false to reset).
   */
  async observe(
    mic: string,
    pctFraction: number,
    ts: string,
    connected: boolean,
  ): Promise<AlertPayload | null> {
    const t = this.tracker(mic);

    if (!connected) {
      // Reset streak; keep state so reconnect at low re-confirms.
      t.lowStreak = 0;
      return null;
    }

    // Hysteresis re-arm: once recovered above rearm, allow future alerts.
    if (pctFraction >= this.cfg.rearm) {
      t.state = "ok";
      t.lowStreak = 0;
      return null;
    }

    const isLow = pctFraction <= this.cfg.lowTrigger;
    if (!isLow) {
      // Between lowTrigger and rearm: neither fire nor re-arm (dead-band).
      t.lowStreak = 0;
      return null;
    }

    // Low reading.
    t.lowStreak += 1;
    if (t.state === "low") return null; // already alerted this low episode
    if (t.lowStreak < this.cfg.confirmReads) return null; // anti-flap

    // Falling edge confirmed: fire once.
    t.state = "low";
    const payload: AlertPayload = { mic, level: Math.round(pctFraction * 100), ts };
    t.lastAlertTs = ts;
    if (this.cfg.url) {
      try {
        await this.post(this.cfg.url, payload);
      } catch (err) {
        // Swallow network errors; the pulse page still shows the low state.
        console.error(`[webhook] POST failed for ${mic}:`, err);
      }
    }
    return payload;
  }
}
