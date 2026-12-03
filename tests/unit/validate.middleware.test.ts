/**
 * validate middleware (spec 045 §8): the body handlers receive is the schema's CLEANED output.
 * Before this, the output was discarded, so unknown fields, un-applied defaults and un-applied
 * transforms all reached the handlers as raw client input.
 */

import { describe, it, expect } from "@jest/globals";
import { fakeNext, fakeRequest, fakeResponse } from "../helpers/express-fakes.js";
import { z } from "zod";
import { validate, validateBody } from "@middleware/validate.middleware.js";

const run = async (mw: ReturnType<typeof validate>, req: object) => {
  const next = fakeNext();
  await mw(fakeRequest(req), fakeResponse(), next);
  return next;
};

describe("validate middleware — body", () => {
  const schema = z.object({
    name: z.string().trim().min(2),
    country: z.string().default("Pakistan"),
    phone: z.string().transform((p) => `+92${p.replace(/\D/g, "").replace(/^0/, "")}`),
  });

  it("replaces req.body with the cleaned output (trim, default, transform)", async () => {
    const req = { body: { name: "  Sara  ", phone: "0333 2359864" } };
    const next = await run(validateBody(schema), req);

    expect(next).toHaveBeenCalledWith(); // no error
    expect(req.body).toEqual({ name: "Sara", country: "Pakistan", phone: "+923332359864" });
  });

  it("drops fields the schema does not declare (mass-assignment guard)", async () => {
    const req = {
      body: { name: "Sara", phone: "03332359864", userId: "someone-else", role: "ADMIN", id: "x" },
    };
    await run(validateBody(schema), req);

    expect(req.body).not.toHaveProperty("userId");
    expect(req.body).not.toHaveProperty("role");
    expect(req.body).not.toHaveProperty("id");
  });

  it("keeps declared optional fields, including a honeypot", async () => {
    const withHoneypot = z.object({ name: z.string(), _honeypot: z.string().optional() });
    const req = { body: { name: "Sara", _honeypot: "bot" } };
    await run(validateBody(withHoneypot), req);
    expect(req.body._honeypot).toBe("bot"); // the controller still sees it and can reject the bot
  });

  it("on invalid input leaves the body untouched and forwards a ValidationError", async () => {
    const original = { name: "S", phone: "1" };
    const req = { body: { ...original } };
    const next = await run(validateBody(schema), req);

    const err = next.mock.calls[0]?.[0] as Error | undefined;
    expect(err?.name).toBe("ValidationError");
    expect(req.body).toEqual(original);
  });
});

describe("validate middleware — query and params stay raw", () => {
  it('does not substitute coerced query values (coerce.boolean("false") would become true)', async () => {
    const query = z.object({
      isActive: z.coerce.boolean().optional(),
      page: z.coerce.number().default(1),
    });
    const req = { query: { isActive: "false" }, params: {} };
    const next = await run(validate({ query }), req);

    expect(next).toHaveBeenCalledWith();
    expect(req.query).toEqual({ isActive: "false" }); // still the raw string, no injected `page`
  });

  it("does not touch params either", async () => {
    const params = z.object({ id: z.string().trim() });
    const req = { params: { id: " abc " } };
    await run(validate({ params }), req);
    expect(req.params).toEqual({ id: " abc " });
  });
});
