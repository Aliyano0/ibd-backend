/**
 * The test process must not be able to send real email (spec 041 §10 fallout).
 *
 * Running the DB-backed XPay suites sent **21 real messages through the live Brevo
 * account** — including the amount-mismatch ops alert to the admin address — because
 * `tests/setup.ts` loads the developer's `.env` (live credentials) *before* its fake
 * defaults, and the new notification layer runs for real inside those suites.
 *
 * The guard added to `tests/setup.ts` forces the mailer onto its credential-less
 * local path. This suite locks both the guard and its effect, because the failure
 * mode is silent: a later tidy-up that "restores the real credentials for local
 * testing" would email a customer or an ops inbox from a test run and nothing would
 * fail. The same reasoning as the H2 source-lock in `csrf.middleware.test.ts`.
 */

import fs from "fs";
import path from "path";

describe("test email guard — no real mail from the test process", () => {
  it("runs with the mailer on its credential-less local path", () => {
    expect(process.env.EMAIL_SERVICE).toBe("nodemailer");
    expect(process.env.EMAIL_USER).toBe("");
    expect(process.env.EMAIL_PASSWORD).toBe("");
  });

  it("keeps the guard in tests/setup.ts", () => {
    const source = fs.readFileSync(path.join(process.cwd(), "tests/setup.ts"), "utf8");

    expect(source).toMatch(/process\.env\.EMAIL_SERVICE = ["']nodemailer["']/);
    expect(source).toMatch(/process\.env\.EMAIL_USER = ["']{2}/);
    expect(source).toMatch(/process\.env\.EMAIL_PASSWORD = ["']{2}/);
  });

  it("routes every provider call through sendEmail — the guarded entry point", () => {
    // `sendHtmlEmail` (Brevo) must have exactly one caller, `email.service.ts`. A new
    // direct caller would bypass the guard and could email a real inbox from a test.
    const srcDir = path.join(process.cwd(), "src");
    const offenders: string[] = [];

    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);

        if (entry.isDirectory()) {
          walk(full);
          continue;
        }
        if (!entry.name.endsWith(".ts")) continue;

        const relative = path.relative(srcDir, full).split(path.sep).join("/");

        // The definition itself, and the one legitimate caller.
        if (relative === "services/brevo.service.ts") continue;
        if (relative === "services/email.service.ts") continue;

        if (/sendHtmlEmail\s*\(/.test(fs.readFileSync(full, "utf8"))) {
          offenders.push(relative);
        }
      }
    };

    walk(srcDir);

    expect(offenders).toEqual([]);
  });
});
