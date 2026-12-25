# 073 — All scheduled jobs in one nightly run

Asked by the owner 2026-12-25: all jobs between 2 and 5 at night, so they do not wake the database again during the day.
Status: **built and tested 2026-12-25, not released.** [Progress](./073-Progress.md) ·
[Test cases](./073-nightly-jobs-TEST-CASES.md) · Continues [070](./070-neon-idle-again.md)

## 1. Before
| Job | When | Woke the database |
|---|---|---|
| Reminders for abandoned carts | every 3 hours | 8 times a day |
| XPay check while there is no XPay work | every 6 hours | shared with the reminders |
| Clean-up | 2:00 | once |
| XPay money report, monitoring digest | 3:00, 3:05 | shared with the reminders |
| Review emails | 10:00 Pakistan | once |

The hours without "Pakistan" were the server's own, and no time zone is set for it in the Dockerfile. In UTC, 2:00 is
7 in the morning here.

## 2. Now
From **04:00 Pakistan time**, one minute apart: clean-up and the XPay check, money report, monitoring digest, review emails,
cart reminders. The database wakes once and can stop about 10 minutes later.

- All start within Neon's 5 minutes, so it stays up in between even when the jobs in the middle are switched off.
- They stay separate crons: one that hangs or fails does not stop the others.
- At 4 and not at 2, because reminders go to carts left alone for 6 hours: at 4 that takes in carts left until 22:00.
- `src/utils/nightly-window.ts` holds the hour. A new daily job goes in `nightly(...)` in `src/jobs/index.ts`.

## 3. What stays on time
- **XPay checks while a payment is open** (every 10 and 15 minutes): they finish payments whose message from XPay was lost. A
  customer cannot wait for the night. Without XPay work they do not ask the database (070).
- **Starts and ends of deals**: they happen at the hour the owner chose. They ask nothing in between.
- The first check after a restart, so that nothing is missed.

## 4. What it costs
- A cart reminder arrives at about 4 in the morning after 6 to 30 hours; it was 6 to 9 hours, at any hour. A saved
  checkout lasts 72 hours, so the customer still has at least 42 hours to use the link.
- Review emails arrive at night instead of at 10:00.
- If the server is down at 4:00, that night is skipped. Clean-up, review emails and reminders catch up the next night.
- With XPay on, a payment signal that was missed completely is found within a day instead of 6 hours. (XPay is off.)

"One reminder per person in 24 hours" became 23: a full day would skip every second night when a run starts a moment
earlier than the one before. In practice it is one a night.

`IBDAbandonedCartJobNotRunning` now fires after 26 hours (was 6). The alerts are paused; load the rules again when
monitoring is resumed.
