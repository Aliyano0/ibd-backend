/**
 * Spec 052 §4.1 and §5: brands on products, the brand filter, search by brand, the filter options with counts, and what
 * each kind of reader gets to see.
 */
import { describeDb } from "../helpers/db-availability.js";
import { createTestUser } from "../helpers/auth.js";
import request from "supertest";
import { createApp } from "../../src/app.ts";
import DatabaseClient, { prisma as appPrisma } from "../../src/config/database.ts";

interface ProductBody {
  id: string;
  brand?: Record<string, unknown> | null;
  brandId?: string | null;
}

interface Option {
  id: string;
  name: string;
  slug: string;
  type: string;
  count: number;
}

describeDb("Brands on products", () => {
  const app = createApp();
  const api = "/api/v1";
  const runId = Math.random().toString(36).slice(2, 8).replace(/[0-9]/g, "q");
  let bearer: string;

  const brandIds: Record<string, string> = {};
  const slugs: Record<string, string> = {};
  const productIds: Record<string, string> = {};
  let parentId: string;
  let childId: string;

  const get = async (url: string, asAdmin = false) => {
    const call = request(app).get(`${api}${url}`);
    if (asAdmin) call.set("Authorization", bearer);
    return (await call.expect(200)).body.data;
  };

  /** Which of this suite's products a list answered with, by their short keys. */
  const keysOf = (products: ProductBody[]) =>
    Object.keys(productIds)
      .filter((key) => products.some((product) => product.id === productIds[key]))
      .sort();

  const list = async (query: string) =>
    keysOf((await get(`/products?limit=100&categoryIds=${parentId}&${query}`)).products);

  const options = async (query: string): Promise<Option[]> =>
    (await get(`/brands?${query}`)).brands as Option[];

  /** `{ dollar: 2, piano: 1 }` for this suite's category tree. */
  const counts = async (query = "") =>
    Object.fromEntries(
      (await options(`categoryIds=${parentId}&${query}`)).map((option) => [
        Object.keys(slugs).find((key) => slugs[key] === option.slug) ?? option.slug,
        option.count,
      ]),
    );

  beforeAll(async () => {
    bearer = (await createTestUser("ADMIN", "brand-products@example.com")).bearer;
    const prisma = await DatabaseClient.connect();

    const brands = [
      ["dollar", "Dollar", true, 1],
      ["piano", "Piano", true, 0],
      ["hidden", "Shadow", false, 2],
      ["unused", "Unused", true, 3],
    ] as const;
    for (const [key, label, isActive, displayOrder] of brands) {
      const brand = await prisma.brand.create({
        data: {
          name: `${label} ${runId}`,
          nameKey: `${label} ${runId}`.toLowerCase(),
          slug: `${label}-${runId}`.toLowerCase(),
          isActive,
          displayOrder,
        },
      });
      brandIds[key] = brand.id;
      slugs[key] = brand.slug;
    }

    const parent = await prisma.category.create({
      data: { name: `Writing ${runId}`, slug: `writing-${runId}` },
    });
    parentId = parent.id;
    childId = (
      await prisma.category.create({
        data: { name: `Pens ${runId}`, slug: `pens-${runId}`, parentId },
      })
    ).id;

    // key, brand, category, price, stock, active
    const products = [
      ["d1", "dollar", () => childId, 100, 5, true],
      ["d2", "dollar", () => parentId, 500, 0, true],
      ["p1", "piano", () => childId, 300, 5, true],
      ["h1", "hidden", () => childId, 200, 5, true],
      ["n1", null, () => childId, 200, 5, true],
      ["dx", "dollar", () => childId, 100, 5, false],
    ] as const;
    for (const [key, brand, category, price, stockQuantity, isActive] of products) {
      const product = await prisma.product.create({
        data: {
          name: `Item ${key} ${runId}`,
          slug: `item-${key}-${runId}`,
          sku: `ITEM-${key}-${runId}`,
          price,
          stockQuantity,
          isActive,
          isFeatured: true,
          categories: { create: [{ categoryId: category() }] },
          ...(brand ? { brand: { connect: { id: brandIds[brand] as string } } } : {}),
        },
      });
      productIds[key] = product.id;
    }
  });

  afterAll(async () => {
    try {
      const prisma = await DatabaseClient.connect();
      await prisma.product.deleteMany({ where: { slug: { endsWith: runId } } });
      await prisma.category.deleteMany({ where: { parentId, slug: { endsWith: runId } } });
      await prisma.category.deleteMany({ where: { slug: { endsWith: runId } } });
      await prisma.brand.deleteMany({ where: { nameKey: { contains: runId } } });
    } finally {
      await DatabaseClient.disconnect();
    }
  });

  describe("filtering the product list", () => {
    it("filters by one brand", async () => {
      expect(await list(`brand=${slugs.dollar}`)).toEqual(["d1", "d2"]);
    });

    it("filters by several brands, in any order or letter case", async () => {
      const both = ["d1", "d2", "p1"];
      expect(await list(`brand=${slugs.dollar},${slugs.piano}`)).toEqual(both);
      expect(await list(`brand=${slugs.piano},${slugs.dollar?.toUpperCase()}`)).toEqual(both);
    });

    it("combines the brand with the other filters", async () => {
      expect(await list(`brand=${slugs.dollar}&inStock=true`)).toEqual(["d1"]);
      expect(await list(`brand=${slugs.dollar},${slugs.piano}&minPrice=200`)).toEqual(["d2", "p1"]);
    });

    it.each([
      ["an unknown brand", () => "no-such-brand"],
      ["a hidden brand", () => slugs.hidden as string],
      ["text that is not a slug", () => "%25%25"],
    ])("matches nothing for %s", async (_label, value) => {
      expect(await list(`brand=${value()}`)).toEqual([]);
    });

    it("ignores an empty brand parameter", async () => {
      expect(await list("brand=")).toEqual(["d1", "d2", "h1", "n1", "p1"]);
    });

    it("finds products by a visible brand's name, and not by a hidden one's", async () => {
      expect(keysOf((await get(`/products?limit=100&search=Piano ${runId}`)).products)).toEqual([
        "p1",
      ]);
      expect(keysOf((await get(`/products?limit=100&search=Shadow ${runId}`)).products)).toEqual(
        [],
      );
    });
  });

  describe("GET /brands (filter options)", () => {
    it("counts active products in the category and its subcategories", async () => {
      expect(await counts()).toEqual({ piano: 1, dollar: 2 });
    });

    it("returns only public fields, in the admin's order", async () => {
      const found = await options(`categoryIds=${parentId}`);
      expect(found.map((option) => option.slug)).toEqual([slugs.piano, slugs.dollar]);
      expect(Object.keys(found[0] as Option).sort()).toEqual([
        "count",
        "id",
        "name",
        "slug",
        "type",
      ]);
    });

    it("narrows to the subcategory", async () => {
      expect(
        Object.fromEntries(
          (await options(`categoryId=${childId}`)).map((option) => [option.slug, option.count]),
        ),
      ).toEqual({ [slugs.piano as string]: 1, [slugs.dollar as string]: 1 });
    });

    it("follows the other filters", async () => {
      expect(await counts("inStock=true")).toEqual({ piano: 1, dollar: 1 });
      expect(await counts("maxPrice=150")).toEqual({ dollar: 1 });
      expect(await counts(`search=Item p1 ${runId}`)).toEqual({ piano: 1 });
      expect(await counts("isNewArrival=true")).toEqual({});
    });

    it("does not narrow the counts by the selected brand", async () => {
      expect(await counts(`brand=${slugs.dollar}`)).toEqual({ piano: 1, dollar: 2 });
    });

    it("keeps a selected brand with no matches so it can be unticked", async () => {
      expect(await counts(`maxPrice=150&brand=${slugs.piano}`)).toEqual({ piano: 0, dollar: 1 });
    });

    it("leaves out hidden and unknown brands, even when they are selected", async () => {
      expect(await counts(`brand=${slugs.hidden},no-such-brand`)).toEqual({ piano: 1, dollar: 2 });
    });

    it("never counts inactive products, whatever the caller sends", async () => {
      const data = await get(`/brands?categoryIds=${parentId}&includeInactive=true`, true);
      expect((data.brands as Option[]).find((option) => option.slug === slugs.dollar)?.count).toBe(
        2,
      );
    });
  });

  describe("what each reader sees", () => {
    const publicBrand = () => ({
      id: brandIds.dollar,
      name: `Dollar ${runId}`,
      slug: slugs.dollar,
      type: "BRAND",
    });
    const find = (products: ProductBody[], key: string) =>
      products.find((product) => product.id === productIds[key]) as ProductBody;

    it("public list and product page: the brand, without brandId", async () => {
      const { products } = await get(`/products?limit=100&categoryIds=${parentId}`);
      const page = await get(`/products/slug/item-d1-${runId}`);
      for (const product of [find(products, "d1"), page as ProductBody]) {
        expect(product.brand).toEqual(publicBrand());
        expect(product).not.toHaveProperty("brandId");
      }
    });

    it("public reads: a hidden or missing brand is null", async () => {
      const { products } = await get(`/products?limit=100&categoryIds=${parentId}`);
      for (const key of ["h1", "n1"]) {
        expect(find(products, key).brand).toBeNull();
        expect(find(products, key)).not.toHaveProperty("brandId");
      }
      const byId = await get(`/products/${productIds.h1}`);
      expect(byId.brand).toBeNull();
      expect(byId).not.toHaveProperty("brandId");
    });

    it("staff reads: brandId and whether the brand is visible", async () => {
      const byId = await get(`/products/${productIds.h1}`, true);
      expect(byId.brandId).toBe(brandIds.hidden);
      expect(byId.brand).toMatchObject({ id: brandIds.hidden, isActive: false });

      const { products } = await get(
        `/products?limit=100&includeInactive=true&categoryIds=${parentId}`,
        true,
      );
      expect(find(products, "h1")).toMatchObject({
        brandId: brandIds.hidden,
        brand: { isActive: false },
      });
      expect(find(products, "n1")).toMatchObject({ brandId: null, brand: null });
    });

    it("other product routes and nested records do not return brandId", async () => {
      const featured = await get("/products/featured?limit=100");
      const category = await get(`/categories/${childId}/products?limit=100`);
      for (const rows of [featured, category]) {
        const products = (Array.isArray(rows) ? rows : rows.products) as ProductBody[];
        expect(products.length).toBeGreaterThan(0);
        for (const product of products) expect(product).not.toHaveProperty("brandId");
      }

      // The shape cart and order queries use: a product loaded through a relation.
      const link = await appPrisma.productCategory.findFirstOrThrow({
        where: { productId: productIds.h1 as string },
        include: { product: true },
      });
      expect(link.product).not.toHaveProperty("brandId");
    });
  });

  describe("assigning a brand", () => {
    const body = (suffix: string, extra: Record<string, unknown> = {}) => ({
      name: `Assigned ${suffix} ${runId}`,
      slug: `assigned-${suffix}-${runId}`,
      sku: `ASSIGNED-${suffix}-${runId}`,
      price: 50,
      categoryIds: [childId],
      ...extra,
    });
    const create = (data: Record<string, unknown>) =>
      request(app).post(`${api}/admin/products`).set("Authorization", bearer).send(data);
    const update = (id: string, data: Record<string, unknown>) =>
      request(app).put(`${api}/admin/products/${id}`).set("Authorization", bearer).send(data);
    const storedBrand = async (id: string) =>
      (await appPrisma.product.findUniqueOrThrow({ where: { id }, select: { brandId: true } }))
        .brandId;

    it("saves, changes and clears the brand", async () => {
      const created = await create(body("a", { brandId: brandIds.dollar })).expect(201);
      const id = created.body.data.id as string;
      expect(created.body.data).toMatchObject({
        brandId: brandIds.dollar,
        brand: { slug: slugs.dollar, isActive: true },
      });

      const changed = await update(id, { brandId: brandIds.piano }).expect(200);
      expect(changed.body.data.brandId).toBe(brandIds.piano);

      await update(id, { name: `Renamed ${runId}` }).expect(200);
      expect(await storedBrand(id)).toBe(brandIds.piano);

      const cleared = await update(id, { brandId: null }).expect(200);
      expect(cleared.body.data).toMatchObject({ brandId: null, brand: null });
      expect(await storedBrand(id)).toBeNull();
    });

    it("allows a product with no brand", async () => {
      const created = await create(body("b")).expect(201);
      expect(created.body.data).toMatchObject({ brandId: null, brand: null });
    });

    it("answers 404 for an unknown brand and changes nothing", async () => {
      await create(body("c", { brandId: "does-not-exist" })).expect(404);
      await update(productIds.n1 as string, {
        brandId: "does-not-exist",
        categoryIds: [parentId],
      }).expect(404);

      expect(await storedBrand(productIds.n1 as string)).toBeNull();
      const links = await appPrisma.productCategory.findMany({
        where: { productId: productIds.n1 as string },
      });
      expect(links.map((link) => link.categoryId)).toEqual([childId]);
    });

    it("refuses to assign a hidden brand but lets a product keep the one it has", async () => {
      await create(body("d", { brandId: brandIds.hidden })).expect(400);
      await update(productIds.n1 as string, { brandId: brandIds.hidden }).expect(400);
      await update(productIds.h1 as string, { brandId: brandIds.hidden, price: 210 }).expect(200);
      expect(await storedBrand(productIds.h1 as string)).toBe(brandIds.hidden);
    });
  });

  // Last: it changes the brands the tests above rely on.
  describe("cached answers follow brand changes", () => {
    it("shows a rename and then a removal on the next read", async () => {
      const url = `/products/slug/item-p1-${runId}`;
      const optionsUrl = `categoryId=${childId}`;
      await get(url);
      await options(optionsUrl);

      await request(app)
        .put(`${api}/admin/brands/${brandIds.piano}`)
        .set("Authorization", bearer)
        .send({ name: `Grand Piano ${runId}` })
        .expect(200);
      expect((await get(url)).brand.name).toBe(`Grand Piano ${runId}`);
      expect((await options(optionsUrl)).map((option) => option.name)).toContain(
        `Grand Piano ${runId}`,
      );

      await request(app)
        .delete(`${api}/admin/brands/${brandIds.piano}`)
        .set("Authorization", bearer)
        .expect(200);
      expect((await get(url)).brand).toBeNull();
      expect((await options(optionsUrl)).map((option) => option.id)).not.toContain(brandIds.piano);
    });
  });
});
