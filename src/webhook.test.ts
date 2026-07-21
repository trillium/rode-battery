import { test, expect, describe } from "bun:test";
import { WebhookNotifier, type AlertPayload, type WebhookConfig } from "./webhook";

const ts = () => new Date().toISOString();

function makeNotifier(overrides: Partial<WebhookConfig> = {}) {
  const posts: AlertPayload[] = [];
  const cfg: WebhookConfig = {
    url: "http://example.test/hook",
    lowTrigger: 0.2,
    rearm: 0.25,
    confirmReads: 2,
    ...overrides,
  };
  const n = new WebhookNotifier(cfg, async (_url, p) => {
    posts.push(p);
  });
  return { n, posts };
}

describe("falling-edge firing", () => {
  test("fires once after N consecutive low reads", async () => {
    const { n, posts } = makeNotifier();
    expect(await n.observe("tx1", 0.5, ts(), true)).toBeNull(); // ok
    expect(await n.observe("tx1", 0.18, ts(), true)).toBeNull(); // low read 1 (not confirmed)
    const fired = await n.observe("tx1", 0.15, ts(), true); // low read 2 -> fire
    expect(fired).not.toBeNull();
    expect(fired!.mic).toBe("tx1");
    expect(fired!.level).toBe(15);
    expect(posts.length).toBe(1);
  });

  test("does not fire again while staying low", async () => {
    const { n, posts } = makeNotifier();
    await n.observe("tx1", 0.18, ts(), true);
    await n.observe("tx1", 0.15, ts(), true); // fire
    await n.observe("tx1", 0.1, ts(), true);
    await n.observe("tx1", 0.05, ts(), true);
    expect(posts.length).toBe(1);
  });
});

describe("hysteresis re-arm", () => {
  test("re-arms only at >= rearm, then can fire again", async () => {
    const { n, posts } = makeNotifier();
    await n.observe("tx1", 0.18, ts(), true);
    await n.observe("tx1", 0.15, ts(), true); // fire #1
    expect(posts.length).toBe(1);

    // Recover into dead-band (0.20..0.25) — should NOT re-arm.
    await n.observe("tx1", 0.22, ts(), true);
    await n.observe("tx1", 0.18, ts(), true);
    await n.observe("tx1", 0.15, ts(), true); // still armed=low, no new fire
    expect(posts.length).toBe(1);

    // Recover above rearm — re-arms.
    await n.observe("tx1", 0.4, ts(), true);
    await n.observe("tx1", 0.18, ts(), true);
    await n.observe("tx1", 0.15, ts(), true); // fire #2
    expect(posts.length).toBe(2);
  });
});

describe("anti-flap", () => {
  test("single low read does not fire", async () => {
    const { n, posts } = makeNotifier({ confirmReads: 3 });
    await n.observe("tx1", 0.15, ts(), true);
    await n.observe("tx1", 0.5, ts(), true); // recovered before confirm
    await n.observe("tx1", 0.15, ts(), true);
    await n.observe("tx1", 0.5, ts(), true);
    expect(posts.length).toBe(0);
  });
});

describe("disconnect handling", () => {
  test("disconnect resets streak, no fire", async () => {
    const { n, posts } = makeNotifier();
    await n.observe("tx1", 0.18, ts(), true); // low read 1
    await n.observe("tx1", 0, ts(), false); // disconnected -> reset
    await n.observe("tx1", 0.18, ts(), true); // low read 1 again
    expect(posts.length).toBe(0); // needs 2 consecutive, disconnect broke streak
    await n.observe("tx1", 0.15, ts(), true); // now read 2 -> fire
    expect(posts.length).toBe(1);
  });
});

describe("per-mic independence", () => {
  test("tx1 and tx2 tracked separately", async () => {
    const { n, posts } = makeNotifier({ confirmReads: 1 });
    await n.observe("tx1", 0.15, ts(), true);
    await n.observe("tx2", 0.5, ts(), true);
    expect(posts.length).toBe(1);
    expect(posts[0].mic).toBe("tx1");
  });
});

describe("no url configured", () => {
  test("still returns payload without posting", async () => {
    const { n } = makeNotifier({ url: null, confirmReads: 1 });
    const fired = await n.observe("tx1", 0.1, ts(), true);
    expect(fired).not.toBeNull();
  });
});
