import type { CourierProvider } from "./courier.types.js";

/** The only courier code recorded until the owner's provider is agreed (spec 055 §1/§4). */
export const MANUAL_COURIER_CODE = "manual";

/**
 * Staff handover: no API, no automatic statuses and no public link format yet.
 * The `https://` link a staff member enters on the shipment is stored as-is; it is not generated here.
 */
export const manualProvider: CourierProvider = {
  code: MANUAL_COURIER_CODE,
  trackingUrl: () => null,
};
