// One-off verification: checks product re-categorization status (spec 016).
// Usage: npx tsx scripts/verify-recategorization.ts
import 'dotenv/config';
import DatabaseClient from '../src/config/database.js';
import type { PrismaClient } from '@prisma/client';

async function main() {
  const prisma: PrismaClient = await DatabaseClient.connect();

  const [totalProducts, activeCategories, mappings, productsWithoutCategory] =
    await Promise.all([
      prisma.product.count(),
      prisma.category.count({ where: { isActive: true } }),
      prisma.productCategory.groupBy({
        by: ['categoryId'],
        _count: { _all: true },
      }),
      prisma.product.count({
        where: { categories: { none: {} } },
      }),
    ]);

  const categories = await prisma.category.findMany({
    where: { isActive: true },
    select: { id: true, name: true, parentId: true, displayOrder: true },
    orderBy: { displayOrder: 'asc' },
  });

  const countByCategory = new Map(
    mappings.map((m) => [m.categoryId, m._count._all])
  );

  const parents = categories.filter((c) => !c.parentId);
  console.log('\n=== Re-categorization Verification (Spec 016) ===\n');
  console.log(`Active categories:         ${activeCategories}`);
  console.log(`Total products:            ${totalProducts}`);
  console.log(`Products without category: ${productsWithoutCategory}`);
  console.log(
    `Products categorized:      ${totalProducts - productsWithoutCategory}`
  );
  console.log(
    `Coverage:                  ${totalProducts === 0 ? 'N/A' : Math.round(((totalProducts - productsWithoutCategory) / totalProducts) * 100) + '%'}\n`
  );

  console.log('Distribution across parent categories:');
  for (const parent of parents) {
    const direct = countByCategory.get(parent.id) ?? 0;
    let childTotal = 0;
    const children = categories.filter((c) => c.parentId === parent.id);
    for (const child of children) {
      childTotal += countByCategory.get(child.id) ?? 0;
    }
    console.log(
      `  ${parent.name}: ${direct + childTotal} products (${direct} direct, ${childTotal} in subcategories)`
    );
  }

  if (productsWithoutCategory === 0) {
    console.log(
      '\n✅ SUCCESS: All products are mapped to the new category hierarchy.'
    );
  } else {
    console.log(
      `\n⚠️ ${productsWithoutCategory} product(s) still have no category mapping:`
    );
    const uncategorized = await prisma.product.findMany({
      where: { categories: { none: {} } },
      select: { id: true, name: true, sku: true, isActive: true },
    });
    for (const p of uncategorized) {
      console.log(
        `  - ${p.name} (SKU: ${p.sku}, id: ${p.id}, active: ${p.isActive})`
      );
    }
  }

  await DatabaseClient.disconnect();
}

main().catch((error) => {
  console.error('Verification failed:', error);
  process.exit(1);
});
