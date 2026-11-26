// One-off: adds "Gift Wraps & Decorative Paper" subcategory under Paper Products
// and maps the holographic decorated sheet product to it (spec 016 re-categorization).
// Usage: npx tsx scripts/add-gift-wraps-category.ts
import "dotenv/config";
import DatabaseClient from "../src/config/database.js";
import type { PrismaClient } from "@prisma/client";

const PARENT_NAME = "Paper Products";
const SUB_NAME = "Gift Wraps & Decorative Paper";
const SUB_SLUG = "gift-wraps-decorative-paper";
const PRODUCT_SKU = "IBD-holographic sheet-026";

async function main() {
  const prisma: PrismaClient = await DatabaseClient.connect();

  // 1. Find parent category
  const parent = await prisma.category.findFirst({
    where: { name: PARENT_NAME },
  });
  if (!parent) throw new Error(`Parent category not found: ${PARENT_NAME}`);

  // 2. Create subcategory (idempotent by slug), displayOrder after existing children
  const children = await prisma.category.findMany({
    where: { parentId: parent.id },
    orderBy: { displayOrder: "desc" },
    take: 1,
  });
  const nextOrder = (children[0]?.displayOrder ?? 0) + 1;

  const sub = await prisma.category.upsert({
    where: { slug: SUB_SLUG },
    update: { parentId: parent.id, isActive: true },
    create: {
      name: SUB_NAME,
      slug: SUB_SLUG,
      description: "Gift wrapping paper, holographic sheets and decorative papers",
      parentId: parent.id,
      displayOrder: nextOrder,
      isActive: true,
    },
  });
  console.log(
    `✅ Subcategory ready: ${sub.name} (slug: ${sub.slug}, displayOrder: ${sub.displayOrder}, parent: ${PARENT_NAME})`,
  );

  // 3. Map product to the new subcategory (idempotent)
  const product = await prisma.product.findUnique({
    where: { sku: PRODUCT_SKU },
    select: { id: true, name: true },
  });
  if (!product) throw new Error(`Product not found: ${PRODUCT_SKU}`);

  const existing = await prisma.productCategory.findUnique({
    where: { productId_categoryId: { productId: product.id, categoryId: sub.id } },
  });
  if (!existing) {
    await prisma.productCategory.create({
      data: { productId: product.id, categoryId: sub.id },
    });
    console.log(`✅ Mapped product "${product.name}" (${PRODUCT_SKU}) → ${SUB_NAME}`);
  } else {
    console.log(`ℹ️ Product "${product.name}" already mapped to ${SUB_NAME}`);
  }

  await DatabaseClient.disconnect();
}

main().catch((error) => {
  console.error("Failed:", error);
  process.exit(1);
});
