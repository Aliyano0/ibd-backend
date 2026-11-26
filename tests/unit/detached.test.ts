/**
 * `runDetached` (spec 041 §10 — the "after the 2xx" requirement).
 *
 * The XPay transitions now fire customer emails, and §10 requires those sends to
 * happen **after** the webhook 2xx rather than inside the request path. That makes
 * this helper load-bearing in a way that is easy to get wrong:
 *
 *  · a bare `void task()` defers nothing — the promise body starts on the current
 *    tick — and lets a synchronous throw escape and kill the process
 *  · a rejection nobody handles becomes an unhandled rejection, which in Node takes
 *    the process down: a broken mail template could stop payments
 *
 * Both are silent in review and loud in production, so both are pinned here.
 */

import { jest } from "@jest/globals";

jest.mock("@utils/logger.js");

import { runDetached } from "@utils/detached.js";

/** Lets the microtask queue drain so a detached task can settle. */
const drainMicrotasks = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe("runDetached (spec 041 §10)", () => {
  it("runs the task without making the caller wait for it", async () => {
    let finished = false;

    runDetached("test.slow", async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      finished = true;
    });

    // The caller has already moved on: nothing awaited the send, so the webhook can
    // answer XPay first.
    expect(finished).toBe(false);

    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(finished).toBe(true);
  });

  it("contains a rejected task instead of raising an unhandled rejection", async () => {
    let attempted = false;

    runDetached("test.rejects", async () => {
      attempted = true;
      throw new Error("SMTP is down");
    });

    await drainMicrotasks();

    // Reaching this line is the assertion: an unhandled rejection would be reported
    // by Jest as a failure of this suite, not silently swallowed.
    expect(attempted).toBe(true);
  });

  it("contains a task that throws synchronously — why it defers through a promise", async () => {
    const syncThrow = (() => {
      throw new Error("template blew up");
    }) as unknown as () => Promise<void>;

    expect(() => runDetached("test.sync-throw", syncThrow)).not.toThrow();

    await drainMicrotasks();
  });

  it("tolerates a task that returns nothing (a stubbed notification)", async () => {
    // The DB-backed suites stub the notification module, so a task there returns
    // `undefined` rather than a promise — a rejection handler that assumed a thenable
    // would break every one of those suites.
    const stub = (() => undefined) as unknown as () => Promise<void>;

    expect(() => runDetached("test.stub", stub)).not.toThrow();

    await drainMicrotasks();
  });
});
