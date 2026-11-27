/**
 * Spec 052 §3–§4: admin brand management. Who may call these routes is covered by route-access.test.ts.
 */
import { describeDb } from "../helpers/db-availability.js";
import { createTestUser } from "../helpers/auth.js";
import request from "supertest";
import { createApp } from "../../src/app.ts";
import DatabaseClient from "../../src/config/database.ts";

interface ListedBrand {
  id: string;
  name: string;
  isActive: boolean;
  displayOrder: number;
  productCount: number;
}

describeDb("Admin brand management", () => {
  const app = createApp();
  const base = "/api/v1/admin/brands";
  // Letters only, so it survives slugging unchanged and keeps this run's records apart from any other.
  const runId = Math.random().toString(36).slice(2, 8).replace(/[0-9]/g, "q");
  const named = (name: string) => `${name} ${runId}`;
  let bearer: string;
  let productId: string;

  const create = (body: Record<string, unknown>) =>
    request(app).post(base).set("Authorization", bearer).send(body);
  const update = (id: string, body: Record<string, unknown>) =>
    request(app).put(`${base}/${id}`).set("Authorization", bearer).send(body);
  const listOwn = async () => {
    const response = await request(app).get(base).set("Authorization", bearer).expect(200);
    return (response.body.data.brands as ListedBrand[]).filter((brand) =>
      brand.name.includes(runId),
    );
  };

  beforeAll(async () => {
    bearer = (await createTestUser("ADMIN", "brand-admin@example.com")).bearer;
    const prisma = await DatabaseClient.connect();
    const product = await prisma.product.create({
      data: {
        name: `Brand link product ${runId}`,
        slug: `brand-link-product-${runId}`,
        sku: `BRAND-LINK-${runId}`,
        price: 100,
      },
    });
    productId = product.id;
  });

  afterAll(async () => {
    try {
      const prisma = await DatabaseClient.connect();
      await prisma.product.deleteMany({ where: { slug: { endsWith: runId } } });
      await prisma.brand.deleteMany({ where: { nameKey: { contains: runId } } });
    } finally {
      // An open connection keeps Jest running, so a failing cleanup must still close it.
      await DatabaseClient.disconnect();
    }
  });

  describe("create", () => {
    it("creates a visible brand with a slug made on the server", async () => {
      const response = await create({ name: `  M&G   ${runId} `, slug: "ignored" }).expect(201);
      expect(response.body.data).toMatchObject({
        name: `M&G ${runId}`,
        slug: `m-and-g-${runId}`,
        type: "BRAND",
        isActive: true,
        productCount: 0,
      });
      expect(response.body.data).not.toHaveProperty("nameKey");
    });

    it("creates a publisher and puts each new brand after the last one", async () => {
      const first = await create({ name: named("Oxford"), type: "PUBLISHER" }).expect(201);
      const second = await create({ name: named("Pilot") }).expect(201);
      expect(first.body.data.type).toBe("PUBLISHER");
      expect(second.body.data.displayOrder).toBeGreaterThan(first.body.data.displayOrder);
    });

    it("refuses the same name in another case or spacing", async () => {
      await create({ name: named("Dollar") }).expect(201);
      const response = await create({ name: `  DOLLAR    ${runId}` }).expect(409);
      expect(response.body.message).toContain("already exists");
    });

    it("gives a different name that makes the same slug a numbered slug", async () => {
      const first = await create({ name: named("Kids Wish") }).expect(201);
      const second = await create({ name: `Kids-Wish ${runId}` }).expect(201);
      expect(second.body.data.slug).toBe(`${first.body.data.slug}-2`);
    });

    it("answers 422 for a name that cannot make a slug", async () => {
      await create({ name: "&&&" }).expect(422);
    });
  });

  describe("update", () => {
    it("renames and changes the type but keeps the slug, so shared links keep working", async () => {
      const created = await create({ name: named("Citfree") }).expect(201);
      const response = await update(created.body.data.id, {
        name: named("Citifree"),
        type: "PUBLISHER",
        slug: "changed",
      }).expect(200);
      expect(response.body.data).toMatchObject({
        name: named("Citifree"),
        type: "PUBLISHER",
        slug: created.body.data.slug,
      });
    });

    it("allows a change of letter case only", async () => {
      const created = await create({ name: named("shiny") }).expect(201);
      await update(created.body.data.id, { name: named("Shiny") }).expect(200);
    });

    it("refuses a rename onto another brand's name", async () => {
      await create({ name: named("Fuji") }).expect(201);
      const other = await create({ name: named("Mercury") }).expect(201);
      await update(other.body.data.id, { name: named("FUJI") }).expect(409);
    });

    it("answers 404 for an unknown brand", async () => {
      await update("does-not-exist", { isActive: false }).expect(404);
      await request(app).delete(`${base}/does-not-exist`).set("Authorization", bearer).expect(404);
    });
  });

  describe("remove and restore", () => {
    it("hides the brand, keeps its product links and lets it be restored", async () => {
      const created = await create({ name: named("Casio") }).expect(201);
      const id = created.body.data.id as string;
      const prisma = await DatabaseClient.connect();
      await prisma.product.update({ where: { id: productId }, data: { brandId: id } });

      const removed = await request(app)
        .delete(`${base}/${id}`)
        .set("Authorization", bearer)
        .expect(200);
      expect(removed.body.data).toMatchObject({ id, isActive: false, productCount: 1 });
      const stored = await prisma.product.findUniqueOrThrow({
        where: { id: productId },
        select: { brandId: true },
      });
      expect(stored.brandId).toBe(id);
      expect((await listOwn()).find((brand) => brand.id === id)?.isActive).toBe(false);

      // A hidden brand keeps its name: say how to get it back instead of only "already exists".
      const duplicate = await create({ name: named("casio") }).expect(409);
      expect(duplicate.body.message).toMatch(/hidden.*restore/i);

      const restored = await update(id, { isActive: true }).expect(200);
      expect(restored.body.data.isActive).toBe(true);
    });

    it("counts active products only", async () => {
      const prisma = await DatabaseClient.connect();
      const created = await create({ name: named("Tuff") }).expect(201);
      await prisma.product.create({
        data: {
          name: `Removed product ${runId}`,
          slug: `removed-product-${runId}`,
          sku: `BRAND-REMOVED-${runId}`,
          price: 100,
          isActive: false,
          brandId: created.body.data.id,
        },
      });
      expect((await listOwn()).find((brand) => brand.id === created.body.data.id)).toMatchObject({
        productCount: 0,
      });
    });
  });

  describe("reorder", () => {
    const reorder = (order: unknown) =>
      request(app).put(`${base}/reorder`).set("Authorization", bearer).send({ order });

    it("saves the order and the list follows it", async () => {
      const a = (await create({ name: named("Order A") }).expect(201)).body.data;
      const b = (await create({ name: named("Order B") }).expect(201)).body.data;
      await reorder([
        { id: b.id, displayOrder: a.displayOrder },
        { id: a.id, displayOrder: b.displayOrder },
      ]).expect(200);
      const ids = (await listOwn()).map((brand) => brand.id);
      expect(ids.indexOf(b.id)).toBeLessThan(ids.indexOf(a.id));
    });

    it("changes nothing when one brand is unknown", async () => {
      const brand = (await create({ name: named("Order C") }).expect(201)).body.data;
      await reorder([
        { id: brand.id, displayOrder: 0 },
        { id: "does-not-exist", displayOrder: 1 },
      ]).expect(404);
      expect((await listOwn()).find((item) => item.id === brand.id)?.displayOrder).toBe(
        brand.displayOrder,
      );
    });

    it.each([
      ["an empty list", []],
      ["a negative position", [{ id: "x", displayOrder: -1 }]],
      [
        "the same brand twice",
        [
          { id: "x", displayOrder: 0 },
          { id: "x", displayOrder: 1 },
        ],
      ],
    ])("answers 422 for %s", async (_label, order) => {
      await reorder(order).expect(422);
    });
  });
});
