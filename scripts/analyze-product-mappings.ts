import "dotenv/config";
import type { Prisma } from "@prisma/client";
import DatabaseClient from "../src/config/database.js";
import logger from "../src/utils/logger.js";
import { writeFileSync } from "fs";
import { join } from "path";

/**
 * Smart Product Categorization Script
 *
 * Analyzes existing products and suggests which new categories they should belong to
 * based on product name, SKU, and current categories.
 */

interface ProductMapping {
  productId: string;
  productName: string;
  sku: string;
  currentCategories: string[];
  suggestedCategories: string[];
  confidence: "high" | "medium" | "low";
  reasoning: string;
}

// Keyword mapping for category suggestions
const CATEGORY_KEYWORDS = {
  "writing-instruments": {
    pens: ["pen", "ballpoint", "gel pen", "fountain"],
    pencils: ["pencil", "graphite", "lead"],
    "markers-highlighters": ["marker", "highlighter", "permanent marker", "whiteboard marker"],
    "fountain-pens": ["fountain pen", "ink pen"],
  },
  "notebooks-registers": {
    "spiral-notebooks": ["spiral", "notebook", "wire bound"],
    "hardbound-registers": ["hardbound", "hardcover", "register"],
    "softbound-registers": ["softbound", "softcover", "register"],
    "single-line-notebooks": ["ruled", "lined", "single line"],
    "graph-notebooks": ["graph", "grid", "squared"],
    "drawing-books": ["drawing", "sketch", "art book"],
    "office-registers-nb": ["office register", "logbook", "record book"],
  },
  "office-supplies-new": {
    "staplers-punches": ["stapler", "staple", "punch", "hole punch", "stamp"],
    "paper-clips-pins": ["paper clip", "clip", "pin", "fastener"],
    "files-folders": ["file", "folder", "binder", "l-folder"],
    "office-registers-os": ["office register", "logbook", "record book"],
    "calculators-new": ["calculator", "scientific calculator"],
    "desk-organizers": ["organizer", "pen holder", "desk tray"],
  },
  "school-supplies": {
    "geometry-sets": ["geometry", "compass", "protractor", "set square"],
    "erasers-sharpeners": ["eraser", "sharpener", "rubber"],
    "rulers-scales": ["ruler", "scale", "measuring"],
    "pencil-cases-bags": ["pencil case", "pencil box", "pouch"],
    "crayons-coloring": ["crayon", "color pencil", "coloring"],
    "school-bags": ["school bag", "backpack", "bag"],
  },
  "art-supplies": {
    "paints-colors": ["paint", "watercolor", "acrylic", "poster color"],
    brushes: ["brush", "paint brush"],
    "sketch-pads-drawing": ["sketch pad", "drawing pad", "art pad"],
    "coloring-materials": ["coloring pencil", "pastel", "art pencil"],
    "canvas-art-paper": ["canvas", "art paper", "drawing paper"],
  },
  "adhesives-tapes": {
    "glue-sticks-liquid": ["glue", "adhesive", "glue stick"],
    "pvc-tapes": ["pvc tape", "electrical tape", "insulation tape"],
    "double-sided-tapes": ["double sided", "mounting tape", "foam tape"],
    "correction-tapes-fluid": ["correction tape", "white out", "correction fluid"],
  },
  "paper-products": {
    "a4-paper": ["a4 paper", "a4 sheet"],
    "photocopy-paper": ["photocopy", "xerox", "copy paper"],
    "colored-paper": ["colored paper", "construction paper", "craft paper"],
    "chart-paper": ["chart paper", "chart", "presentation paper"],
    "specialty-paper": ["glossy", "matte", "photo paper"],
  },
  "books-reading": {
    textbooks: ["textbook", "course book", "academic"],
    "novels-fiction": ["novel", "story", "fiction", "magic book"],
    "reference-books": ["dictionary", "encyclopedia", "reference"],
    "educational-books": ["educational", "learning", "activity book"],
  },
};

type ProductWithCategories = Prisma.ProductGetPayload<{
  include: { categories: { include: { category: { select: { name: true; slug: true } } } } };
}>;

function analyzeProduct(product: ProductWithCategories): ProductMapping {
  const name = product.name.toLowerCase();
  const sku = product.sku.toLowerCase();
  const searchText = `${name} ${sku}`;

  const suggestedCategories: string[] = [];
  const matchReasons: string[] = [];
  let totalMatches = 0;

  // Check each category and subcategory
  for (const [_parentSlug, subcategories] of Object.entries(CATEGORY_KEYWORDS)) {
    for (const [subSlug, keywords] of Object.entries(subcategories)) {
      const matches = keywords.filter((keyword) => searchText.includes(keyword.toLowerCase()));

      if (matches.length > 0) {
        suggestedCategories.push(subSlug);
        matchReasons.push(`"${matches.join(", ")}" → ${subSlug}`);
        totalMatches += matches.length;
      }
    }
  }

  // Determine confidence based on number of matches
  let confidence: "high" | "medium" | "low";
  if (totalMatches >= 2) {
    confidence = "high";
  } else if (totalMatches === 1) {
    confidence = "medium";
  } else {
    confidence = "low";
  }

  return {
    productId: product.id,
    productName: product.name,
    sku: product.sku,
    currentCategories: product.categories.map((pc) => pc.category.name),
    suggestedCategories,
    confidence,
    reasoning:
      matchReasons.length > 0
        ? matchReasons.join("; ")
        : "No keyword matches found - manual categorization needed",
  };
}

async function generateProductMappings() {
  const prisma = await DatabaseClient.connect();

  try {
    logger.info("🔍 Analyzing products for category suggestions...\n");

    // Fetch all products with their current categories
    const products = await prisma.product.findMany({
      include: {
        categories: {
          include: {
            category: {
              select: {
                name: true,
                slug: true,
              },
            },
          },
        },
      },
      orderBy: {
        name: "asc",
      },
    });

    logger.info(`📦 Found ${products.length} products to analyze\n`);

    const mappings: ProductMapping[] = [];
    let highConfidence = 0;
    let mediumConfidence = 0;
    let lowConfidence = 0;

    // Analyze each product
    for (const product of products) {
      const mapping = analyzeProduct(product);
      mappings.push(mapping);

      // Count confidence levels
      if (mapping.confidence === "high") highConfidence++;
      else if (mapping.confidence === "medium") mediumConfidence++;
      else lowConfidence++;

      // Log individual results
      const emoji =
        mapping.confidence === "high" ? "✅" : mapping.confidence === "medium" ? "⚠️" : "❓";
      logger.info(`${emoji} ${mapping.productName}`);
      logger.info(`   SKU: ${mapping.sku}`);
      logger.info(`   Current: ${mapping.currentCategories.join(", ") || "None"}`);
      logger.info(`   Suggested: ${mapping.suggestedCategories.join(", ") || "None"}`);
      logger.info(`   Confidence: ${mapping.confidence.toUpperCase()}`);
      logger.info(`   Reason: ${mapping.reasoning}\n`);
    }

    // Generate CSV report
    const csvHeader =
      "Product ID,Product Name,SKU,Current Categories,Suggested Categories,Confidence,Reasoning\n";
    const csvRows = mappings
      .map(
        (m) =>
          `"${m.productId}","${m.productName}","${m.sku}","${m.currentCategories.join("; ")}","${m.suggestedCategories.join("; ")}","${m.confidence}","${m.reasoning}"`,
      )
      .join("\n");

    const csvContent = csvHeader + csvRows;
    const csvPath = join(process.cwd(), "product-category-mappings.csv");
    writeFileSync(csvPath, csvContent, "utf-8");

    // Generate JSON report
    const jsonPath = join(process.cwd(), "product-category-mappings.json");
    writeFileSync(jsonPath, JSON.stringify(mappings, null, 2), "utf-8");

    // Summary
    logger.info("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
    logger.info("📊 ANALYSIS SUMMARY");
    logger.info("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n");
    logger.info(`Total Products: ${products.length}`);
    logger.info(
      `✅ High Confidence: ${highConfidence} (${Math.round((highConfidence / products.length) * 100)}%)`,
    );
    logger.info(
      `⚠️  Medium Confidence: ${mediumConfidence} (${Math.round((mediumConfidence / products.length) * 100)}%)`,
    );
    logger.info(
      `❓ Low Confidence: ${lowConfidence} (${Math.round((lowConfidence / products.length) * 100)}%) - needs manual review\n`,
    );

    logger.info("📄 Reports Generated:");
    logger.info(`   CSV: ${csvPath}`);
    logger.info(`   JSON: ${jsonPath}\n`);

    logger.info("📋 Next Steps:");
    logger.info("   1. Review the generated CSV/JSON files");
    logger.info("   2. Adjust suggested categories as needed");
    logger.info("   3. Use the admin UI to apply the mappings");
    logger.info("   4. Low confidence products will need manual categorization\n");

    // Category usage statistics
    const categoryUsage = new Map<string, number>();
    mappings.forEach((m) => {
      m.suggestedCategories.forEach((cat) => {
        categoryUsage.set(cat, (categoryUsage.get(cat) || 0) + 1);
      });
    });

    logger.info("📊 Most Common Suggested Categories:");
    const sortedUsage = Array.from(categoryUsage.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);

    sortedUsage.forEach(([cat, count]) => {
      logger.info(`   ${cat}: ${count} products`);
    });
  } catch (error) {
    logger.error("❌ Analysis failed:", error);
    throw error;
  } finally {
    await DatabaseClient.disconnect();
  }
}

// Run analysis
generateProductMappings()
  .then(() => {
    logger.info("\n✅ Product mapping analysis completed");
    process.exit(0);
  })
  .catch((error) => {
    logger.error("❌ Analysis script failed:", error);
    process.exit(1);
  });
