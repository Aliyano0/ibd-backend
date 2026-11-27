import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function checkDatabase() {
  try {
    // Get all categories
    const categories = await prisma.category.findMany({
      include: {
        children: true,
        parent: true,
      },
    });

    console.log("\n=== EXISTING CATEGORIES ===");
    console.log(`Total categories: ${categories.length}\n`);

    const parentCategories = categories.filter((c) => !c.parentId);
    console.log("Parent Categories:");
    parentCategories.forEach((cat) => {
      console.log(`- ${cat.name} (${cat.slug})`);
      const children = categories.filter((c) => c.parentId === cat.id);
      if (children.length > 0) {
        children.forEach((child) => {
          console.log(`  └─ ${child.name} (${child.slug})`);
        });
      }
    });

    // Get all products
    const products = await prisma.product.findMany({
      include: {
        categories: {
          include: {
            category: true,
          },
        },
      },
      take: 20,
    });

    console.log("\n=== EXISTING PRODUCTS ===");
    console.log(`Total products: ${products.length}\n`);

    products.forEach((product) => {
      console.log(`- ${product.name}`);
      if (product.categories.length > 0) {
        console.log(`  Categories: ${product.categories.map((pc) => pc.category.name).join(", ")}`);
      }
    });

    // Check for variants
    const productsWithVariants = await prisma.product.findMany({
      where: {
        hasVariants: true,
      },
      include: {
        variants: true,
      },
    });

    console.log("\n=== PRODUCTS WITH VARIANTS ===");
    console.log(`Total: ${productsWithVariants.length}\n`);
    productsWithVariants.forEach((product) => {
      console.log(`- ${product.name}`);
      product.variants.forEach((v) => {
        console.log(`  └─ ${v.name} (${v.sku}) - ${v.attributes}`);
      });
    });
  } catch (error) {
    console.error("Error:", error);
  } finally {
    await prisma.$disconnect();
  }
}

checkDatabase();
