/**
 * Spec 061 B5: the update schema is derived from the create schema. These cases pin what each accepts and refuses.
 */
import {
  createShippingMethodSchema,
  updateShippingMethodSchema,
} from "@validators/shippingMethod.validator.js";

const full = {
  name: "Standard",
  code: "standard-1",
  description: "Slow and steady",
  duration: "3-5 days",
  baseCost: 200,
  freeShippingThreshold: 5000,
  conditionalCost: 100,
  isActive: true,
  displayOrder: 2,
};

const bad = {
  name: "ab",
  code: "No Spaces",
  description: "x".repeat(501),
  duration: "1",
  baseCost: -1,
  freeShippingThreshold: 1000001,
  conditionalCost: 100001,
  isActive: "yes",
  displayOrder: 1.5,
};

const badMessages = [
  "name: Name must be at least 3 characters",
  "code: Code must contain only lowercase letters, numbers, hyphens, and underscores",
  "description: Description too long",
  "duration: Duration must be at least 3 characters",
  "baseCost: Base cost must be non-negative",
  "freeShippingThreshold: Threshold too high",
  "conditionalCost: Conditional cost too high",
  "isActive: Invalid input: expected boolean, received string",
  "displayOrder: Invalid input: expected int, received number",
];

const issues = (
  schema: typeof createShippingMethodSchema | typeof updateShippingMethodSchema,
  input: unknown,
) => {
  const result = schema.safeParse(input);
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};

describe.each([
  ["create", createShippingMethodSchema],
  ["update", updateShippingMethodSchema],
] as const)("%s shipping method", (_name, schema) => {
  it("accepts a full method and keeps every field", () => {
    expect(schema.parse(full)).toEqual(full);
  });

  it("drops unknown fields", () => {
    expect(schema.parse({ ...full, id: "x" })).toEqual(full);
  });

  it("refuses bad values with the same messages, in field order", () => {
    expect(issues(schema, bad)).toEqual(badMessages);
  });

  it("allows the two free-shipping fields to be cleared", () => {
    const input = { ...full, freeShippingThreshold: null, conditionalCost: null };
    expect(schema.parse(input)).toEqual(input);
  });

  it.each(["name", "code", "duration", "baseCost", "isActive"])("refuses null for %s", (field) => {
    expect(issues(schema, { ...full, [field]: null })).toHaveLength(1);
  });
});

describe("only an update", () => {
  it("may leave everything out, and adds no field of its own", () => {
    expect(updateShippingMethodSchema.parse({})).toEqual({});
  });

  it.each(["description", "displayOrder"])("may clear %s with null", (field) => {
    expect(updateShippingMethodSchema.parse({ [field]: null })).toEqual({ [field]: null });
    expect(issues(createShippingMethodSchema, { ...full, [field]: null })).toHaveLength(1);
  });

  it("is where the required fields of a create come from", () => {
    expect(issues(createShippingMethodSchema, {}).map((m) => m.split(":")[0])).toEqual([
      "name",
      "code",
      "duration",
      "baseCost",
    ]);
  });
});
