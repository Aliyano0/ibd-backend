/**
 * Inquiry controller + validation middleware together (spec 045).
 *
 * The route is `validateBody(createInquirySchema)` → controller. The middleware replaces `req.body`
 * with the cleaned values, so the service must receive the NORMALISED phone, trimmed text and no
 * unknown fields — checked here through the real middleware and schema.
 */

import { fakeNext, fakeRequest, fakeResponse } from "../helpers/express-fakes.js";
import type { CreateInquiryData } from "@validators/inquiry.validator.js";
import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const createInquiry = jest.fn(async (_input: CreateInquiryData, _ip?: string) => ({ id: "inq_1" }));
jest.unstable_mockModule("@services/inquiry.service.js", () => ({
  createInquiry: (input: CreateInquiryData, ip?: string) => createInquiry(input, ip),
}));

const { createInquiry: controller } = await import("@controllers/inquiry.controller.js");
const { validateBody } = await import("@middleware/validate.middleware.js");
const { createInquirySchema } = await import("@validators/inquiry.validator.js");

const makeRes = () => {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
};

/** Run the same two steps Express runs for the route; each step gets its own `next`. */
const call = async (parts: object, res = makeRes()) => {
  const req = fakeRequest(parts);
  const validateNext = fakeNext();
  await validateBody(createInquirySchema)(req, fakeResponse(res), validateNext);
  const failed = (validateNext.mock.calls[0]?.length ?? 0) > 0;
  if (failed) return { res, next: validateNext };

  const next = fakeNext();
  await controller(req, fakeResponse(res), next);
  return { res, next };
};

describe("inquiry route (middleware + controller)", () => {
  beforeEach(() => createInquiry.mockClear());

  it("hands the service the CLEANED values, not the raw body", async () => {
    const req = {
      ip: "203.0.113.7",
      body: {
        type: "BULK_ORDER",
        name: "  Ahmed Khan  ",
        phone: "0333 235 9864",
        email: "",
        message: "  50 reams of A4 paper  ",
        status: "CLOSED",
      },
    };
    const { res } = await call(req);

    const [input, ip] = createInquiry.mock.calls[0];
    expect(input.phone).toBe("923332359864"); // normalised
    expect(input.name).toBe("Ahmed Khan"); //    trimmed
    expect(input.message).toBe("50 reams of A4 paper");
    expect(input.email).toBeUndefined(); //      '' means "not provided"
    expect(input).not.toHaveProperty("status"); // unknown fields never reach the service
    expect(ip).toBe("203.0.113.7");
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it("never reaches the service when the body is invalid", async () => {
    const { next } = await call({
      body: { type: "BULK_ORDER", name: "A", phone: "x", message: "y" },
    });
    expect(createInquiry).not.toHaveBeenCalled();
    expect((next.mock.calls[0]?.[0] as Error | undefined)?.name).toBe("ValidationError");
  });

  it("passes an unexpected service failure to the error handler", async () => {
    createInquiry.mockRejectedValueOnce(new Error("db down"));
    const { next } = await call({
      body: {
        type: "SCHOOL_LIST",
        name: "Sara Ali",
        phone: "03332359864",
        message: "Class 5 list please",
      },
    });
    expect(next).toHaveBeenCalledTimes(1);
  });
});
