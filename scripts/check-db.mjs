import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function checkDatabase() {
  try {
    console.log("Connecting to database...\n");

    // Get all categories
    const categories = await prisma.category.findMany({
      include: {
        children: true,
        parent: true,
      },
      orderBy: {
        displayOrder: "asc",
      },
    });

    console.log("=== EXISTING CATEGORIES ===");
    console.log(`Total categories: ${categories.length}\n`);

    const parentCategories = categories.filter((c) => !c.parentId);
    console.log("Parent Categories:");
    parentCategories.forEach((cat) => {
      console.log(`- ${cat.name} (slug: ${cat.slug})`);
      const children = categories.filter((c) => c.parentId === cat.id);
      if (children.length > 0) {
        children.forEach((child) => {
          console.log(`  └─ ${child.name} (slug: ${child.slug})`);
        });
      }
    });

    // Get all products
    const productCount = await prisma.product.count();
    const products = await prisma.product.findMany({
      include: {
        categories: {
          include: {
            category: true,
          },
        },
      },
      take: 50,
    });

    console.log("\n=== EXISTING PRODUCTS ===");
    console.log(`Total products in database: ${productCount}`);
    console.log(`Showing first ${products.length} products:\n`);

    products.forEach((product) => {
      console.log(`- ${product.name} (SKU: ${product.sku})`);
      if (product.categories.length > 0) {
        console.log(`  Categories: ${product.categories.map((pc) => pc.category.name).join(", ")}`);
      } else {
        console.log(`  Categories: [UNCATEGORIZED]`);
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
    if (productsWithVariants.length > 0) {
      productsWithVariants.forEach((product) => {
        console.log(`- ${product.name}`);
        product.variants.forEach((v) => {
          console.log(`  └─ ${v.name} (${v.sku})`);
          console.log(`     Attributes: ${v.attributes}`);
        });
      });
    } else {
      console.log("No products with variants found.");
    }

    console.log("\n✓ Database check completed successfully");
  } catch (error) {
    console.error("Error:", error.message);
  } finally {
    await prisma.$disconnect();
  }
}

checkDatabase();
