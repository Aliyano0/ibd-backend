/**
 * Gives existing products their approved brands (spec 052 §8).
 *
 *   DIRECT_URL=postgresql://… npm run brands:assign                 # dry run: shows the plan, writes nothing
 *   DIRECT_URL=postgresql://… npm run brands:assign -- --apply      # writes (local database)
 *   … npm run brands:assign -- --apply --confirm-host=<host>        # writes to a database on another machine
 *
 * It does **not** read `.env`, which has pointed at the production database before: name the database in the shell.
 * Writing to production needs the owner's go-ahead. Direct writes do not clear caches: afterwards, save any brand in
 * the admin dashboard.
 */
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
  type BrandPlan,
} from "./brand-assignments.js";

const section = (title: string, lines: string[]) => {
  console.log(`\n${title} (${lines.length})`);
  for (const line of lines) console.log(`  ${line}`);
};

const report = (plan: BrandPlan) => {
  section(
    "Brands to create",
    plan.create.map((brand) => `${brand.name} [${brand.type}] → ${brand.slug}`),
  );
  section(
    "Products to assign",
    plan.assign.map((item) => `${item.productSlug} → ${item.brandName}`),
  );
  section(
    "Descriptions to correct",
    plan.fixes.map((fix) => fix.productSlug),
  );
  section("Left as they are", plan.notes);
  section("In the approved list but not in this database", plan.missing);
  section("Active products that stay without a brand", plan.unlisted);
};

const main = async () => {
  const options = parseArguments(process.argv.slice(2));
  const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
  console.log(`Database: ${checkTarget(url, options)}`);
  console.log(options.apply ? "Mode: APPLY" : "Mode: dry run");

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    const plan = planBrandAssignments(
      await loadBrandSnapshot(prisma),
      APPROVED_BRANDS,
      DESCRIPTION_FIXES,
    );
    report(plan);

    if (!options.apply) {
      console.log("\nDry run: nothing was written. Add --apply to write.");
      return;
    }
    const result = await applyBrandPlan(prisma, plan);
    console.log(
      `\nWritten: ${result.created} brands created, ${result.assigned} products assigned, ` +
        `${result.fixed} descriptions corrected.`,
    );
    console.log("Now save any brand in the admin dashboard, so cached pages are refreshed.");
  } finally {
    await prisma.$disconnect();
  }
};

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
  console.error(url ? message.replaceAll(url, "<database url>") : message);
  process.exitCode = 1;
});
