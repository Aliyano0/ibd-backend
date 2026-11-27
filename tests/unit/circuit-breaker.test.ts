/**
 * Circuit breaker tests (spec 041 §8.2).
 *
 * The breaker exists so a gateway outage becomes instant degradation instead of
 * requests parked on 20-second timeouts. The behaviours that matter:
 *   · it trips only after N consecutive *gateway* failures (not our 4xx bugs)
 *   · while OPEN it never calls through — that is the whole point
 *   · it recovers only after a successful probe sequence, not one lucky call
 */

import { jest } from "@jest/globals";
import { CircuitOpenError, CircuitBreaker, isGatewayFailure } from "@utils/circuit-breaker.js";

const opts = (overrides: Record<string, unknown> = {}) => ({
  name: "test-breaker",
  failureThreshold: 3,
  successThreshold: 2,
  cooldownMs: 20,
  ...overrides,
});

const fail = (status?: number, code?: string) =>
  Object.assign(new Error("boom"), {
    ...(status === undefined ? {} : { response: { status } }),
    ...(code === undefined ? {} : { code }),
  });

describe("circuit-breaker (spec 041 §8.2)", () => {
  describe("isGatewayFailure classifier", () => {
    it("counts 5xx and transport errors as gateway failures", () => {
      expect(isGatewayFailure(fail(500))).toBe(true);
      expect(isGatewayFailure(fail(503))).toBe(true);
      expect(isGatewayFailure(fail(undefined, "ECONNRESET"))).toBe(true);
      expect(isGatewayFailure(fail(undefined, "ECONNABORTED"))).toBe(true);
      expect(isGatewayFailure(fail(undefined, "ETIMEDOUT"))).toBe(true);
    });

    it("ignores 4xx — a bad payload is our bug, not gateway health", () => {
      expect(isGatewayFailure(fail(400))).toBe(false);
      expect(isGatewayFailure(fail(401))).toBe(false);
      expect(isGatewayFailure(fail(404))).toBe(false);
      expect(isGatewayFailure(fail(422))).toBe(false);
    });

    it("ignores an unclassifiable error", () => {
      expect(isGatewayFailure(new Error("plain"))).toBe(false);
      expect(isGatewayFailure(undefined)).toBe(false);
    });
  });

  describe("state machine", () => {
    it("starts CLOSED and stays closed below the threshold", async () => {
      const breaker = new CircuitBreaker(opts());

      expect(breaker.getState()).toBe("CLOSED");
      for (let i = 0; i < 2; i += 1) {
        await expect(breaker.execute(() => Promise.reject(fail(500)))).rejects.toThrow();
      }
      expect(breaker.getState()).toBe("CLOSED");
    });

    it("trips OPEN after the configured consecutive failures", async () => {
      const states: string[] = [];
      const breaker = new CircuitBreaker(
        opts({ onStateChange: (_from: string, to: string) => states.push(to) }),
      );

      for (let i = 0; i < 3; i += 1) {
        await expect(breaker.execute(() => Promise.reject(fail(500)))).rejects.toThrow();
      }

      expect(breaker.getState()).toBe("OPEN");
      expect(states).toEqual(["OPEN"]);
    });

    it("does NOT trip on 4xx failures", async () => {
      const breaker = new CircuitBreaker(opts());

      for (let i = 0; i < 10; i += 1) {
        await expect(breaker.execute(() => Promise.reject(fail(400)))).rejects.toThrow();
      }

      expect(breaker.getState()).toBe("CLOSED");
    });

    it("while OPEN never invokes the function — it fails fast", async () => {
      // A long cooldown on purpose: with a short one, the call after tripping
      // could legitimately find the cooldown already elapsed and probe. This test
      // is about the short-circuit, so it must not race the clock.
      const breaker = new CircuitBreaker(opts({ cooldownMs: 60_000 }));
      const spy = jest.fn(() => Promise.reject(fail(500)));

      for (let i = 0; i < 3; i += 1) {
        await expect(breaker.execute(spy)).rejects.toThrow();
      }
      expect(spy).toHaveBeenCalledTimes(3);

      // Further calls must be short-circuited without touching the gateway.
      await expect(breaker.execute(spy)).rejects.toBeInstanceOf(CircuitOpenError);
      expect(spy).toHaveBeenCalledTimes(3);
    });

    it("reports a retryAfter hint while OPEN", async () => {
      const breaker = new CircuitBreaker(opts({ cooldownMs: 5_000 }));

      for (let i = 0; i < 3; i += 1) {
        await expect(breaker.execute(() => Promise.reject(fail(500)))).rejects.toThrow();
      }

      const snapshot = breaker.snapshot();
      expect(snapshot.state).toBe("OPEN");
      expect(snapshot.retryAfterMs).toBeGreaterThan(0);
      expect(snapshot.retryAfterMs).toBeLessThanOrEqual(5_000);

      await expect(breaker.execute(async () => "ok")).rejects.toBeInstanceOf(CircuitOpenError);
    });

    it("recovers to CLOSED only after successThreshold successful probes", async () => {
      const breaker = new CircuitBreaker(opts({ cooldownMs: 5, successThreshold: 2 }));

      for (let i = 0; i < 3; i += 1) {
        await expect(breaker.execute(() => Promise.reject(fail(500)))).rejects.toThrow();
      }
      expect(breaker.getState()).toBe("OPEN");

      // Let the cooldown elapse, then probe successfully.
      await new Promise((resolve) => setTimeout(resolve, 10));
      await expect(breaker.execute(async () => "probe-1")).resolves.toBe("probe-1");
      expect(breaker.getState()).toBe("HALF_OPEN");

      // One success is not enough when successThreshold is 2.
      await expect(breaker.execute(async () => "probe-2")).resolves.toBe("probe-2");
      expect(breaker.getState()).toBe("CLOSED");
    });

    it("returns to OPEN when the half-open probe fails", async () => {
      const breaker = new CircuitBreaker(opts({ cooldownMs: 5 }));

      for (let i = 0; i < 3; i += 1) {
        await expect(breaker.execute(() => Promise.reject(fail(500)))).rejects.toThrow();
      }
      await new Promise((resolve) => setTimeout(resolve, 10));

      await expect(breaker.execute(() => Promise.reject(fail(503)))).rejects.toThrow();
      expect(breaker.getState()).toBe("OPEN");
    });

    it("a success in CLOSED resets the consecutive-failure count", async () => {
      const breaker = new CircuitBreaker(opts());

      await expect(breaker.execute(() => Promise.reject(fail(500)))).rejects.toThrow();
      await expect(breaker.execute(() => Promise.reject(fail(500)))).rejects.toThrow();
      await expect(breaker.execute(async () => "ok")).resolves.toBe("ok");

      // Two more failures must not trip it, because the counter restarted.
      await expect(breaker.execute(() => Promise.reject(fail(500)))).rejects.toThrow();
      await expect(breaker.execute(() => Promise.reject(fail(500)))).rejects.toThrow();

      expect(breaker.getState()).toBe("CLOSED");
    });

    it("passes successful results through unchanged", async () => {
      const breaker = new CircuitBreaker(opts());
      await expect(breaker.execute(async () => ({ id: "xpay_pi_1" }))).resolves.toEqual({
        id: "xpay_pi_1",
      });
    });

    it("reset() forces the breaker closed (kill-switch affordance)", async () => {
      const breaker = new CircuitBreaker(opts());

      for (let i = 0; i < 3; i += 1) {
        await expect(breaker.execute(() => Promise.reject(fail(500)))).rejects.toThrow();
      }
      expect(breaker.getState()).toBe("OPEN");

      breaker.reset();
      expect(breaker.getState()).toBe("CLOSED");
      await expect(breaker.execute(async () => "ok")).resolves.toBe("ok");
    });
  });
});
