/**
 * Spec 053 §5 — rollout switch for the required `Idempotency-Key` header.
 *
 * The key is required by default on every order-creation endpoint (web and
 * admin). `CHECKOUT_IDEMPOTENCY_REQUIRED=false` is a **temporary rollback**
 * measure for the cutover window: it restores the pre-spec behaviour where a
 * missing header simply means "no replay guard". It should be removed once the
 * storefront has been live for a full traffic cycle.
 */
export const checkoutIdempotencyRequired = (env: NodeJS.ProcessEnv = process.env): boolean => {
  const value = env.CHECKOUT_IDEMPOTENCY_REQUIRED?.trim().toLowerCase();
  if (!value) return true;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error("CHECKOUT_IDEMPOTENCY_REQUIRED must be true or false");
};
