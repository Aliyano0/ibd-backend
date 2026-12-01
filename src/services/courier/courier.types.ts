import type { Shipment } from "@prisma/client";

/**
 * Spec 055 §4 — the seam for a future courier API.
 *
 * Only `manual` exists today: staff type the courier name and tracking number. A real provider adds a file
 * implementing this interface, its secrets, a signed `/webhooks/courier/:code` and a status mapping.
 * No provider-specific columns or calls belong in the order code.
 */
export interface CourierProvider {
  /** Registry key stored as `Shipment.courierCode`. */
  code: string;
  /** Public tracking link, or null until a provider with a known link format is added. */
  trackingUrl(trackingNumber: string): string | null;
}

/** The only fields a customer-facing answer may expose (spec 055 §5). */
export interface PublicShipment {
  courierName: string;
  trackingNumber: string;
  trackingUrl: string | null;
}

/** Validated shipment fields accepted by both the PUT and the SHIPPED status step (spec 055 §5). */
export interface ShipmentFields {
  courierName: string;
  trackingNumber: string;
  trackingUrl?: string | undefined;
}

export type StoredShipment = Shipment;
