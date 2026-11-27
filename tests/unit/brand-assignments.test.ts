/**
 * Spec 052 §8: assigning the approved brands to products that already exist. The planning is pure (no database); the
 * last block writes to the test database with its own made-up list.
 */
import { describeDb } from "../helpers/db-availability.js";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  APPROVED_BRANDS,
  DESCRIPTION_FIXES,
  applyBrandPlan,
  checkTarget,
  loadBrandSnapshot,
  parseArguments,
  planBrandAssignments,
  type ApprovedBrand,
  type BrandSnapshot,
} from "../../scripts/brand-assignments.ts";
import { createBrandSchema } from "../../src/validators/brand.validator.ts";
import { testDatabaseUrl } from "../helpers/db-availability.js";

describe("the approved list (spec 052 §8.1)", () => {
  const slugs = APPROVED_BRANDS.flatMap((brand) => brand.products);

  it("has 22 brands and one publisher for 29 products", () => {
    expect(APPROVED_BRANDS.filter((brand) => brand.type === "BRAND")).toHaveLength(22);
    expect(
      APPROVED_BRANDS.filter((brand) => brand.type === "PUBLISHER").map((brand) => brand.name),
    ).toEqual(["Oxford"]);
    expect(slugs).toHaveLength(29);
  });

  it("gives no product two brands", () => {
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it("uses names the admin form would accept unchanged", () => {
    for (const { name, type } of APPROVED_BRANDS) {
      expect(createBrandSchema.parse({ name, type })).toEqual({ name, type });
    }
  });

  it("corrects only the Citifree spelling", () => {
    expect(DESCRIPTION_FIXES).toEqual([
      { slug: "citifree-calculator-ct-140e", from: "CTIFREE", to: "Citifree" },
    ]);
  });
});

describe("planning", () => {
  const approved: ApprovedBrand[] = [
    { name: "Dollar", type: "BRAND", products: ["ink", "pencil"] },
    { name: "Oxford", type: "PUBLISHER", products: ["book"] },
    { name: "Ghost", type: "BRAND", products: ["gone"] },
  ];
  const product = (slug: string, extra: Partial<BrandSnapshot["products"][number]> = {}) => ({
    id: `id-${slug}`,
    slug,
    name: slug,
    description: null,
    brandId: null,
    isActive: true,
    ...extra,
  });
  const brand = (name: string, extra: Partial<BrandSnapshot["brands"][number]> = {}) => ({
    id: `brand-${name}`,
    name,
    nameKey: name.toLowerCase(),
    slug: name.toLowerCase(),
    type: "BRAND" as const,
    isActive: true,
    displayOrder: 0,
    ...extra,
  });
  const plan = (snapshot: BrandSnapshot) => planBrandAssignments(snapshot, approved, []);

  it("creates only brands that have a product to take them", () => {
    const result = plan({ brands: [], products: [product("ink"), product("book")] });
    expect(result.create.map((item) => [item.name, item.type, item.slug])).toEqual([
      ["Dollar", "BRAND", "dollar"],
      ["Oxford", "PUBLISHER", "oxford"],
    ]);
    expect(result.assign.map((item) => item.productSlug)).toEqual(["ink", "book"]);
    expect(result.missing).toEqual(["pencil", "gone"]);
  });

  it("puts new brands after existing ones and avoids taken slugs", () => {
    const result = plan({
      brands: [brand("Other", { slug: "dollar", displayOrder: 7 })],
      products: [product("ink"), product("book")],
    });
    expect(result.create.map((item) => [item.slug, item.displayOrder])).toEqual([
      ["dollar-2", 8],
      ["oxford", 9],
    ]);
  });

  it("reuses a brand the admin already added, and keeps its type", () => {
    const result = plan({
      brands: [brand("DOLLAR", { nameKey: "dollar", type: "PUBLISHER" })],
      products: [product("ink")],
    });
    expect(result.create).toEqual([]);
    expect(result.assign).toHaveLength(1);
    expect(result.notes.join(" ")).toMatch(/DOLLAR.*PUBLISHER/);
  });

  it("never replaces a brand already on a product", () => {
    const result = plan({
      brands: [brand("Piano")],
      products: [product("ink", { brandId: "brand-Piano" })],
    });
    expect(result.assign).toEqual([]);
    expect(result.create).toEqual([]);
    expect(result.notes.join(" ")).toMatch(/ink.*keeps "Piano"/);
  });

  it("does not assign a brand the admin has hidden", () => {
    const result = plan({
      brands: [brand("Dollar", { isActive: false })],
      products: [product("ink")],
    });
    expect(result.assign).toEqual([]);
    expect(result.notes.join(" ")).toMatch(/hidden/);
  });

  it("lists active products left without a brand", () => {
    const result = plan({
      brands: [],
      products: [product("ink"), product("tray"), product("old", { isActive: false })],
    });
    expect(result.unlisted).toEqual(["tray"]);
  });

  it("fixes a description only while it still has the mistake", () => {
    const fixes = [{ slug: "ink", from: "CTIFREE", to: "Citifree" }];
    const wrong = product("ink", { description: "The CTIFREE one. CTIFREE!" });
    expect(planBrandAssignments({ brands: [], products: [wrong] }, [], fixes).fixes).toEqual([
      {
        productId: "id-ink",
        productSlug: "ink",
        before: "The CTIFREE one. CTIFREE!",
        after: "The Citifree one. Citifree!",
      },
    ]);
    const right = product("ink", { description: "The Citifree one." });
    expect(planBrandAssignments({ brands: [], products: [right] }, [], fixes).fixes).toEqual([]);
  });
});

describe("which database may be written", () => {
  const local = "postgresql://u:secret-password@127.0.0.1:5433/ibd_local";
  const remote = "postgresql://u:secret-password@db.example.invalid/shop";

  it("reads only --apply and --confirm-host", () => {
    expect(parseArguments([])).toEqual({ apply: false, confirmHost: undefined });
    expect(parseArguments(["--apply", "--confirm-host=db.example.invalid"])).toEqual({
      apply: true,
      confirmHost: "db.example.invalid",
    });
    expect(() => parseArguments(["--aply"])).toThrow(/Unknown argument/);
  });

  it("names the host and database, never the connection string", () => {
    expect(checkTarget(local, { apply: false, confirmHost: undefined })).toBe(
      "127.0.0.1:5433/ibd_local",
    );
  });

  it("previews a remote database without confirmation", () => {
    expect(checkTarget(remote, { apply: false, confirmHost: undefined })).toBe(
      "db.example.invalid/shop",
    );
  });

  it("writes to a local database", () => {
    expect(() => checkTarget(local, { apply: true, confirmHost: undefined })).not.toThrow();
  });

  it.each([
    ["no confirmation", remote, undefined],
    ["another host", remote, "other.example.invalid"],
    ["a ?host= override of a local address", `${local}?host=db.example.invalid`, "127.0.0.1"],
  ])("refuses to write to a remote database with %s", (_label, url, confirmHost) => {
    let message = "";
    try {
      checkTarget(url, { apply: true, confirmHost });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("--confirm-host=db.example.invalid");
    expect(message).not.toContain("secret-password");
  });

  it("writes to a remote database when its host is repeated", () => {
    expect(() =>
      checkTarget(remote, { apply: true, confirmHost: "db.example.invalid" }),
    ).not.toThrow();
  });

  it("refuses when no database is named", () => {
    expect(() => checkTarget(undefined, { apply: false, confirmHost: undefined })).toThrow(
      /DIRECT_URL/,
    );
  });
});

describeDb("applying the plan", () => {
  const runId = Math.random().toString(36).slice(2, 8).replace(/[0-9]/g, "q");
  let prisma: PrismaClient;
  let approved: ApprovedBrand[];
  const slug = (name: string) => `assign-${name}-${runId}`;
  const stored = (name: string) =>
    prisma.product.findUniqueOrThrow({
      where: { slug: slug(name) },
      select: { description: true, brand: { select: { name: true, type: true } } },
    });
  const plan = async () =>
    planBrandAssignments(await loadBrandSnapshot(prisma), approved, [
      { slug: slug("calc"), from: "CTIFREE", to: "Citifree" },
    ]);

  beforeAll(async () => {
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: testDatabaseUrl() }) });
    approved = [
      { name: `Maker ${runId}`, type: "BRAND", products: [slug("calc"), slug("taken")] },
      { name: `Press ${runId}`, type: "PUBLISHER", products: [slug("book")] },
    ];
    const admins = await prisma.brand.create({
      data: { name: `Admins ${runId}`, nameKey: `admins ${runId}`, slug: `admins-${runId}` },
    });
    for (const name of ["calc", "taken", "book"]) {
      await prisma.product.create({
        data: {
          name: `Assign ${name} ${runId}`,
          slug: slug(name),
          sku: `ASSIGN-${name}-${runId}`,
          price: 10,
          description: name === "calc" ? "A CTIFREE calculator" : null,
          ...(name === "taken" ? { brand: { connect: { id: admins.id } } } : {}),
        },
      });
    }
  });

  afterAll(async () => {
    try {
      await prisma.product.deleteMany({ where: { slug: { endsWith: runId } } });
      await prisma.brand.deleteMany({ where: { nameKey: { contains: runId } } });
    } finally {
      await prisma.$disconnect();
    }
  });

  it("planning alone writes nothing", async () => {
    expect((await plan()).assign).toHaveLength(2);
    expect((await stored("calc")).brand).toBeNull();
  });

  it("creates the brands, fills empty ones only and fixes the spelling", async () => {
    expect(await applyBrandPlan(prisma, await plan())).toEqual({
      created: 2,
      assigned: 2,
      fixed: 1,
    });
    expect(await stored("calc")).toEqual({
      description: "A Citifree calculator",
      brand: { name: `Maker ${runId}`, type: "BRAND" },
    });
    expect((await stored("book")).brand).toEqual({ name: `Press ${runId}`, type: "PUBLISHER" });
    expect((await stored("taken")).brand?.name).toBe(`Admins ${runId}`);
  });

  it("has nothing left to do when run again", async () => {
    const again = await plan();
    expect([again.create, again.assign, again.fixes]).toEqual([[], [], []]);
    expect(await applyBrandPlan(prisma, again)).toEqual({ created: 0, assigned: 0, fixed: 0 });
  });

  it("does not overwrite a brand chosen after the plan was made", async () => {
    await prisma.product.update({ where: { slug: slug("book") }, data: { brandId: null } });
    const stale = await plan();
    const chosen = await prisma.brand.findUniqueOrThrow({ where: { slug: `admins-${runId}` } });
    await prisma.product.update({ where: { slug: slug("book") }, data: { brandId: chosen.id } });

    expect((await applyBrandPlan(prisma, stale)).assigned).toBe(0);
    expect((await stored("book")).brand?.name).toBe(`Admins ${runId}`);
  });
});
