import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const categories = await prisma.category.findMany({
    include: {
      parent: true,
      children: true,
      _count: {
        select: { productCategories: true },
      },
    },
    orderBy: { displayOrder: "asc" },
  });

  console.log(`Total categories: ${categories.length}\n`);

  const parents = categories.filter((c) => !c.parentId);
  console.log(`Parent categories: ${parents.length}`);
  parents.forEach((p) => {
    console.log(`  - ${p.name} (${p.children.length} children)`);
  });

  console.log(`\nSubcategories: ${categories.filter((c) => c.parentId).length}`);
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
