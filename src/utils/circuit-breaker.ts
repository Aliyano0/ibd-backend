/**
 * Generic in-memory circuit breaker (spec 041 §8.2).
 *
 * Why this exists: without a breaker, a gateway outage becomes requests parked
 * on 20-second timeouts, checkout requests piling up, and customers watching a
 * spinner. A breaker converts the outage into instant, explicit degradation —
 * the online option is disabled, COD/Bank Transfer keep working, nothing hangs.
 *
 * In-memory and per-process on purpose: this is a *liveness* signal for one
 * gateway, not shared state. With several PM2 workers each breaker trips
 * independently, which is the correct behaviour (no Redis, no distributed
 * coordination — see §8.4).
 */

export type BreakerState = "CLOSED" | "OPEN" | "HALF_OPEN";

export interface BreakerOptions {
  /** Identifies the breaker in logs and metrics, e.g. 'xpay' */
  name: string;
  /** Consecutive failures that trip the breaker */
  failureThreshold: number;
  /** Consecutive successes in HALF_OPEN required to recover */
  successThreshold: number;
  /** How long to stay OPEN before allowing a probe */
  cooldownMs: number;
  /** Counts only these as failures — 4xx responses are our bug, not gateway health */
  isFailure?: (error: unknown) => boolean;
  /** Called on every state change, for logging/metrics */
  onStateChange?: (from: BreakerState, to: BreakerState, name: string) => void;
}

/** Thrown when a call is short-circuited because the breaker is OPEN. */
export class CircuitOpenError extends Error {
  constructor(
    public readonly breakerName: string,
    public readonly retryAfterMs: number,
  ) {
    super(`Circuit breaker "${breakerName}" is open; retry in ${retryAfterMs}ms`);
    this.name = "CircuitOpenError";
  }
}

/**
 * Default failure classifier: network/transport problems and 5xx.
 *
 * 4xx is deliberately excluded — a malformed payload, an expired key or a method
 * that is not enabled all return 4xx, and tripping the breaker on our own
 * misconfiguration would take payments down for everyone instead of surfacing
 * the actual bug.
 */
export const isGatewayFailure = (error: unknown): boolean => {
  const e = error as {
    code?: string;
    status?: number;
    response?: { status?: number };
  };

  const status = e?.status ?? e?.response?.status;
  if (typeof status === "number") return status >= 500;

  const transportCodes = [
    "ECONNRESET",
    "ECONNREFUSED",
    "ETIMEDOUT",
    "EAI_AGAIN",
    "ENOTFOUND",
    "EPIPE",
    "ECONNABORTED", // axios timeout
  ];

  return typeof e?.code === "string" && transportCodes.includes(e.code);
};

export interface BreakerSnapshot {
  name: string;
  state: BreakerState;
  failures: number;
  successes: number;
  openedAt: number | null;
  /** Milliseconds until the next probe is allowed; 0 when not OPEN */
  retryAfterMs: number;
}

export class CircuitBreaker {
  private state: BreakerState = "CLOSED";
  private failures = 0;
  private successes = 0;
  private openedAt = 0;

  private readonly opts: Required<
    Pick<BreakerOptions, "name" | "failureThreshold" | "successThreshold" | "cooldownMs">
  > &
    Pick<BreakerOptions, "isFailure" | "onStateChange">;

  constructor(options: BreakerOptions) {
    this.opts = {
      isFailure: isGatewayFailure,
      ...options,
    };
  }

  getState(): BreakerState {
    return this.state;
  }

  snapshot(): BreakerSnapshot {
    return {
      name: this.opts.name,
      state: this.state,
      failures: this.failures,
      successes: this.successes,
      openedAt: this.state === "OPEN" ? this.openedAt : null,
      retryAfterMs: this.state === "OPEN" ? this.remainingCooldown() : 0,
    };
  }

  private remainingCooldown(): number {
    return Math.max(0, this.opts.cooldownMs - (Date.now() - this.openedAt));
  }

  private transition(to: BreakerState): void {
    if (this.state === to) return;
    const from = this.state;
    this.state = to;
    this.opts.onStateChange?.(from, to, this.opts.name);
  }

  private onSuccess(): void {
    if (this.state === "HALF_OPEN") {
      this.successes += 1;
      if (this.successes >= this.opts.successThreshold) {
        this.failures = 0;
        this.successes = 0;
        this.transition("CLOSED");
      }
      return;
    }

    // A success in CLOSED resets the consecutive-failure count.
    this.failures = 0;
  }

  private onFailure(error: unknown): void {
    // Errors we do not classify as gateway failures (4xx, our own bugs) must not
    // affect the breaker's opinion of gateway health.
    if (this.opts.isFailure && !this.opts.isFailure(error)) return;

    if (this.state === "HALF_OPEN") {
      // The probe failed — back to OPEN for another full cooldown.
      this.failures = this.opts.failureThreshold;
      this.successes = 0;
      this.openedAt = Date.now();
      this.transition("OPEN");
      return;
    }

    this.failures += 1;
    if (this.failures >= this.opts.failureThreshold) {
      this.openedAt = Date.now();
      this.transition("OPEN");
    }
  }

  /**
   * Runs `fn` through the breaker.
   *
   * When OPEN and still cooling down, `fn` is **never invoked** — that is the
   * point: the caller fails fast instead of waiting on a dead gateway.
   */
  async execute<T>(fn: () => Promise<T>): Promise<T> {
    if (this.state === "OPEN") {
      const remaining = this.remainingCooldown();
      if (remaining > 0) {
        throw new CircuitOpenError(this.opts.name, remaining);
      }
      // Cooldown elapsed — allow a single probe.
      this.successes = 0;
      this.transition("HALF_OPEN");
    }

    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (error) {
      this.onFailure(error);
      throw error;
    }
  }

  /** Ops/test affordance: force the breaker closed (e.g. after fixing config). */
  reset(): void {
    this.failures = 0;
    this.successes = 0;
    this.openedAt = 0;
    this.transition("CLOSED");
  }
}

export const createCircuitBreaker = (options: BreakerOptions): CircuitBreaker =>
  new CircuitBreaker(options);
