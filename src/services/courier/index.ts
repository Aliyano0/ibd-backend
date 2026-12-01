import type { CourierProvider } from "./courier.types.js";
import { manualProvider } from "./manual.provider.js";

export type { CourierProvider, PublicShipment, ShipmentFields } from "./courier.types.js";
export { MANUAL_COURIER_CODE, manualProvider } from "./manual.provider.js";

/** Registry keyed by `courierCode`. New providers register here, never in order code. */
const providers = new Map<string, CourierProvider>();

export const registerCourierProvider = (provider: CourierProvider): void => {
  if (providers.has(provider.code)) {
    throw new Error(`Courier provider '${provider.code}' is already registered`);
  }
  providers.set(provider.code, provider);
};

export const getCourierProvider = (code: string): CourierProvider | null =>
  providers.get(code) ?? null;

registerCourierProvider(manualProvider);
