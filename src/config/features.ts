/**
 * Switchable shop features (spec 047). Each one can be turned on or off by the owner in Admin → Features,
 * with the choice stored in the database (`store_settings`) — no deploy needed.
 *
 * To add a future add-on (school lists, bundles, …): add one entry here. The admin screen, the public
 * settings endpoint and the on/off enforcement pick it up from this registry.
 */
export interface FeatureNumberSetting {
  /** `store_settings.key` */
  key: string;
  label: string;
  unit: string;
  defaultValue: number;
  min: number;
  max: number;
}

export interface FeatureDefinition {
  /** Stable id used in URLs and API responses (never changes). */
  id: string;
  /** `store_settings.key` holding "true" / "false". */
  key: string;
  label: string;
  description: string;
  /** Used until the owner makes a choice. Features are OFF until switched on, so a deploy never shows something new by itself. */
  defaultEnabled: boolean;
  setting?: FeatureNumberSetting;
}

export const FEATURES = {
  giftWrap: {
    id: "giftWrap",
    key: "feature.gift_wrap",
    label: "Gift wrap",
    description:
      "Lets customers add gift wrap (and a short printed message) to a product on the product page. One fee per product line. A wrapped item cannot be returned.",
    defaultEnabled: false,
    setting: {
      key: "gift_wrap.fee",
      label: "Gift wrap fee per product line",
      unit: "Rs.",
      defaultValue: 200,
      min: 0,
      max: 5000,
    },
  },
  reviewInvites: {
    id: "reviewInvites",
    key: "feature.review_invites",
    label: "Review invites",
    description:
      "Email a private review link three days after an order is delivered. Reviews are checked before they appear. Orders delivered while this is off get no invite.",
    defaultEnabled: false,
    setting: {
      key: "review_invites.wait_days",
      label: "Days after delivery before the review email",
      unit: "days",
      defaultValue: 3,
      min: 1,
      max: 30,
    },
  },
} as const satisfies Record<string, FeatureDefinition>;

export type FeatureId = keyof typeof FEATURES;

export const FEATURE_LIST: readonly FeatureDefinition[] = Object.values(FEATURES);

export const isFeatureId = (value: string): value is FeatureId =>
  Object.prototype.hasOwnProperty.call(FEATURES, value);
