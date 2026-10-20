/**
 * The XPay sweeps must stay off the database when there is nothing to sweep (spec 049 §5), without
 * ever going deaf to real work. Time is controlled with fake timers; the sweep is a stub.
 */
import { jest, describe, it, expect, beforeAll, afterAll } from '@jest/globals';

jest.mock('@utils/logger.js');

const { gateXPaySweep, markXPayWork } = await import('@utils/xpay-work.js');

const HOUR = 3_600_000;

/** Local-time clock (the gate reads local hours/minutes, like node-cron does). */
const setClock = (day: number, hour: number, minute: number): void => {
  jest.setSystemTime(new Date(2026, 9, day, hour, minute, 0));
};

describe('gateXPaySweep', () => {
  beforeAll(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  it('runs on the first tick after boot, so a restart always re-checks the database', async () => {
    setClock(20, 10, 10);
    const sweep = jest.fn(async () => {});

    await gateXPaySweep('t1', sweep)();

    expect(sweep).toHaveBeenCalledTimes(1);
  });

  it('skips ticks while XPay has been quiet', async () => {
    setClock(20, 10, 10);
    const sweep = jest.fn(async () => {});
    const gated = gateXPaySweep('t2', sweep);
    await gated(); // boot tick

    for (const minute of [20, 30, 40, 50]) {
      setClock(20, 10, minute); // hour 10 is not a check hour, and none of these is :00
      await gated();
    }

    expect(sweep).toHaveBeenCalledTimes(1);
  });

  it('runs every tick once XPay activity is signalled, and for the whole abandon window', async () => {
    setClock(20, 13, 5);
    const sweep = jest.fn(async () => {});
    const gated = gateXPaySweep('t3', sweep);
    await gated(); // boot tick

    markXPayWork();
    setClock(20, 13, 15);
    await gated();
    // 6 h abandon window + 1 h margin: still active 6 h 50 min later, at a non-idle-check minute.
    setClock(20, 19, 55);
    await gated();

    expect(sweep).toHaveBeenCalledTimes(3);
  });

  it('goes quiet again once the window after the last activity has passed', async () => {
    setClock(21, 13, 5);
    const sweep = jest.fn(async () => {});
    const gated = gateXPaySweep('t4', sweep);
    await gated(); // boot tick
    markXPayWork();

    // 13:05 + 7 h 10 min = 20:15 — past the 7 h window, and neither a check hour nor the top of one.
    jest.setSystemTime(Date.now() + 7 * HOUR + 10 * 60_000);
    await gated();

    expect(sweep).toHaveBeenCalledTimes(1);
  });

  it('still checks an idle database at the top of every 6th hour', async () => {
    setClock(22, 3, 10);
    const sweep = jest.fn(async () => {});
    const gated = gateXPaySweep('t5', sweep);
    await gated(); // boot tick

    setClock(22, 5, 0); // hour 5 — not a check hour
    await gated();
    setClock(22, 6, 10); // hour 6 but :10 — not the top of the hour
    await gated();
    expect(sweep).toHaveBeenCalledTimes(1);

    setClock(22, 6, 0); // 06:00 — idle check
    await gated();
    setClock(22, 12, 0); // 12:00 — idle check
    await gated();
    expect(sweep).toHaveBeenCalledTimes(3);
  });

  it('lets a failing sweep reject (the sweeps contain their own failures; the gate adds none)', async () => {
    setClock(23, 10, 10);
    const gated = gateXPaySweep('t6', async () => {
      throw new Error('boom');
    });

    await expect(gated()).rejects.toThrow('boom');
  });
});
