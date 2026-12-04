/**
 * The test process must not be able to send real email (spec 041 §10 fallout, spec 062 §4.1).
 *
 * Running the DB-backed XPay suites once sent **21 real messages through the live Brevo account**, because
 * `tests/setup.ts` loads the developer's `.env`. This suite locks the guard and its effect, because the failure mode
 * is silent: a later tidy-up that "restores the real key for local testing" would email a customer from a test run
 * and nothing would fail.
 */

import fs from "fs";
import path from "path";
import { takeBlockedBrevoCalls } from "../helpers/brevo-guard.js";

describe("test email guard — no real mail from the test process", () => {
  it("runs without a Brevo key", () => {
    expect(process.env.BREVO_API_KEY).toBe("");
  });

  it("refuses, and notes, a request to Brevo", async () => {
    await expect(fetch("https://api.brevo.com/v3/smtp/email", { method: "POST" })).rejects.toThrow(
      "A test tried to reach api.brevo.com",
    );
    expect(takeBlockedBrevoCalls()).toHaveLength(1);
  });

  it("keeps the guard in tests/setup.ts", () => {
    const source = fs.readFileSync(path.join(process.cwd(), "tests/setup.ts"), "utf8");

    expect(source).toMatch(/process\.env\.BREVO_API_KEY = ["']{2}/);
    expect(source).toMatch(/blockBrevo\(\);/);
    expect(source).toMatch(/expect\(takeBlockedBrevoCalls\(\)\)\.toEqual\(\[\]\)/);
  });

  it("sends only through the email service", () => {
    // A new direct caller of the client would skip the `EmailLog` row and the reply-address rule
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
        if (relative === "services/email/brevo-client.ts") continue;
        if (relative === "services/email.service.ts") continue;

        if (/sendBrevoEmail|api\.brevo\.com/.test(fs.readFileSync(full, "utf8"))) {
          offenders.push(relative);
        }
      }
    };

    walk(srcDir);

    expect(offenders).toEqual([]);
  });
});
