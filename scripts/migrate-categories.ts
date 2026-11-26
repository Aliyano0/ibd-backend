import "dotenv/config";
import DatabaseClient from "../src/config/database.js";
import logger from "../src/utils/logger.js";

/**
 * Category Migration Script - Safe Non-Destructive
 *
 * This script creates NEW category structure alongside existing categories.
 * Products can be assigned to both old and new categories during transition.
 * After all products are re-categorized, admin can delete old categories via UI.
 */

interface CategoryData {
  name: string;
  slug: string;
  description: string;
  displayOrder: number;
  children: {
    name: string;
    slug: string;
    description: string;
  }[];
}

const NEW_CATEGORY_STRUCTURE: CategoryData[] = [
  {
    name: "Writing Instruments",
    slug: "writing-instruments",
    description: "Pens, pencils, markers and all writing tools",
    displayOrder: 1,
    children: [
      { name: "Pens", slug: "pens", description: "Ballpoint, gel, and rollerball pens" },
      { name: "Pencils", slug: "pencils", description: "Graphite and colored pencils" },
      {
        name: "Markers & Highlighters",
        slug: "markers-highlighters",
        description: "Permanent markers, whiteboard markers, highlighters",
      },
      {
        name: "Fountain Pens",
        slug: "fountain-pens",
        description: "Classic fountain pens and ink",
      },
    ],
  },
  {
    name: "Notebooks & Registers",
    slug: "notebooks-registers",
    description: "Notebooks, registers, and writing books",
    displayOrder: 2,
    children: [
      {
        name: "Spiral Notebooks",
        slug: "spiral-notebooks",
        description: "Wire-bound spiral notebooks",
      },
      {
        name: "Hardbound Registers",
        slug: "hardbound-registers",
        description: "Durable hardcover registers",
      },
      {
        name: "Softbound Registers",
        slug: "softbound-registers",
        description: "Flexible softcover registers",
      },
      {
        name: "Single-line Notebooks",
        slug: "single-line-notebooks",
        description: "Ruled notebooks for writing",
      },
      {
        name: "Graph Notebooks",
        slug: "graph-notebooks",
        description: "Grid paper notebooks for diagrams",
      },
      {
        name: "Drawing Books",
        slug: "drawing-books",
        description: "Blank pages for sketching and drawing",
      },
    ],
  },
  {
    name: "Office Supplies",
    slug: "office-supplies-new",
    description: "Essential office and workplace supplies",
    displayOrder: 3,
    children: [
      {
        name: "Staplers & Punches",
        slug: "staplers-punches",
        description: "Staplers, hole punches, and staples",
      },
      {
        name: "Paper Clips & Pins",
        slug: "paper-clips-pins",
        description: "Paper clips, pins, and fasteners",
      },
      {
        name: "Files & Folders",
        slug: "files-folders",
        description: "Filing systems and document organizers",
      },
      {
        name: "Office Registers",
        slug: "office-registers-os",
        description: "Office registers, logbooks, and record books",
      },
      {
        name: "Calculators",
        slug: "calculators-new",
        description: "Basic and scientific calculators",
      },
      {
        name: "Desk Organizers",
        slug: "desk-organizers",
        description: "Pen holders, desk trays, and organizers",
      },
    ],
  },
  {
    name: "School Supplies",
    slug: "school-supplies",
    description: "Essential supplies for students",
    displayOrder: 4,
    children: [
      {
        name: "Geometry Sets",
        slug: "geometry-sets",
        description: "Compass, protractor, and geometry tools",
      },
      {
        name: "Erasers & Sharpeners",
        slug: "erasers-sharpeners",
        description: "Pencil erasers and sharpeners",
      },
      {
        name: "Rulers & Scales",
        slug: "rulers-scales",
        description: "Measuring rulers and scales",
      },
      {
        name: "Pencil Cases & Bags",
        slug: "pencil-cases-bags",
        description: "Pencil boxes and cases",
      },
      {
        name: "Crayons & Coloring",
        slug: "crayons-coloring",
        description: "Crayons, color pencils, and coloring materials",
      },
      { name: "School Bags", slug: "school-bags", description: "Backpacks and school bags" },
    ],
  },
  {
    name: "Art Supplies",
    slug: "art-supplies",
    description: "Materials for artists and creative projects",
    displayOrder: 5,
    children: [
      {
        name: "Paints & Colors",
        slug: "paints-colors",
        description: "Watercolors, acrylics, and poster colors",
      },
      { name: "Brushes", slug: "brushes", description: "Paint brushes of various sizes" },
      {
        name: "Sketch Pads & Drawing Books",
        slug: "sketch-pads-drawing",
        description: "Artist sketch pads and drawing paper",
      },
      {
        name: "Coloring Materials",
        slug: "coloring-materials",
        description: "Coloring pencils, markers, and pastels",
      },
      {
        name: "Canvas & Art Paper",
        slug: "canvas-art-paper",
        description: "Canvas boards and specialty art paper",
      },
    ],
  },
  {
    name: "Adhesives & Tapes",
    slug: "adhesives-tapes",
    description: "Glues, tapes, and bonding materials",
    displayOrder: 6,
    children: [
      {
        name: "Glue Sticks & Liquid Glue",
        slug: "glue-sticks-liquid",
        description: "Glue sticks, white glue, and adhesives",
      },
      { name: "PVC Tapes", slug: "pvc-tapes", description: "Electrical and colored PVC tapes" },
      {
        name: "Double-sided Tapes",
        slug: "double-sided-tapes",
        description: "Mounting and double-sided adhesive tapes",
      },
      {
        name: "Correction Tapes & Fluid",
        slug: "correction-tapes-fluid",
        description: "Correction tape and white-out fluid",
      },
    ],
  },
  {
    name: "Paper Products",
    slug: "paper-products",
    description: "Paper for printing, copying, and crafts",
    displayOrder: 7,
    children: [
      { name: "A4 Paper", slug: "a4-paper", description: "Standard A4 printing paper" },
      {
        name: "Photocopy Paper",
        slug: "photocopy-paper",
        description: "High-quality photocopier paper",
      },
      {
        name: "Colored Paper",
        slug: "colored-paper",
        description: "Construction and colored craft paper",
      },
      {
        name: "Chart Paper",
        slug: "chart-paper",
        description: "Large chart and presentation paper",
      },
      {
        name: "Specialty Paper",
        slug: "specialty-paper",
        description: "Glossy, matte, and specialty printing paper",
      },
    ],
  },
  {
    name: "Books & Reading",
    slug: "books-reading",
    description: "Textbooks, novels, and educational books",
    displayOrder: 8,
    children: [
      { name: "Textbooks", slug: "textbooks", description: "School and college textbooks" },
      { name: "Novels & Fiction", slug: "novels-fiction", description: "Story books and novels" },
      {
        name: "Reference Books",
        slug: "reference-books",
        description: "Dictionaries, encyclopedias, and reference materials",
      },
      {
        name: "Educational Books",
        slug: "educational-books",
        description: "Learning and educational books",
      },
    ],
  },
];

async function migrateCategories() {
  const prisma = await DatabaseClient.connect();

  try {
    logger.info("🚀 Starting SAFE category migration...");
    logger.info("ℹ️  This will CREATE new categories WITHOUT deleting existing ones");

    // Check existing categories
    const existingCategories = await prisma.category.findMany({
      select: { id: true, name: true, slug: true },
    });

    logger.info(`📊 Found ${existingCategories.length} existing categories`);
    existingCategories.forEach((cat) => {
      logger.info(`   - ${cat.name} (${cat.slug})`);
    });

    let createdParents = 0;
    let createdChildren = 0;
    let skippedDuplicates = 0;

    // Create new category structure
    for (const parentData of NEW_CATEGORY_STRUCTURE) {
      // Check if parent already exists by slug OR name
      const existingParent = await prisma.category.findFirst({
        where: {
          OR: [{ slug: parentData.slug }, { name: parentData.name }],
        },
      });

      let parentCategory;

      if (existingParent) {
        logger.info(
          `⏭️  Parent category "${parentData.name}" already exists (${existingParent.slug}), skipping...`,
        );
        parentCategory = existingParent;
        skippedDuplicates++;
      } else {
        // Create parent category
        parentCategory = await prisma.category.create({
          data: {
            name: parentData.name,
            slug: parentData.slug,
            description: parentData.description,
            displayOrder: parentData.displayOrder,
            isActive: true,
            parentId: null,
          },
        });
        createdParents++;
        logger.info(`✅ Created parent: ${parentData.name}`);
      }

      // Create subcategories
      for (let i = 0; i < parentData.children.length; i++) {
        const childData = parentData.children[i];

        // Check if child already exists by slug OR name
        const existingChild = await prisma.category.findFirst({
          where: {
            OR: [{ slug: childData.slug }, { name: childData.name }],
          },
        });

        if (existingChild) {
          logger.info(
            `   ⏭️  Subcategory "${childData.name}" already exists (${existingChild.slug}), skipping...`,
          );
          skippedDuplicates++;
        } else {
          await prisma.category.create({
            data: {
              name: childData.name,
              slug: childData.slug,
              description: childData.description,
              parentId: parentCategory.id,
              displayOrder: i,
              isActive: true,
            },
          });
          createdChildren++;
          logger.info(`   ✅ Created subcategory: ${childData.name}`);
        }
      }
    }

    // Final report
    const totalCategories = await prisma.category.count();

    logger.info("\n✅ Migration completed successfully!");
    logger.info("📊 Migration Summary:");
    logger.info(`   - Parent categories created: ${createdParents}`);
    logger.info(`   - Subcategories created: ${createdChildren}`);
    logger.info(`   - Duplicates skipped: ${skippedDuplicates}`);
    logger.info(`   - Total categories in database: ${totalCategories}`);
    logger.info("\nℹ️  Next steps:");
    logger.info("   1. Use admin UI to re-categorize products to new categories");
    logger.info("   2. Products can belong to both old and new categories during transition");
    logger.info("   3. After re-categorization is complete, delete old categories via admin UI");
  } catch (error) {
    logger.error("❌ Migration failed:", error);
    throw error;
  } finally {
    await DatabaseClient.disconnect();
  }
}

// Run migration
migrateCategories()
  .then(() => {
    logger.info("✅ Migration script completed");
    process.exit(0);
  })
  .catch((error) => {
    logger.error("❌ Migration script failed:", error);
    process.exit(1);
  });
