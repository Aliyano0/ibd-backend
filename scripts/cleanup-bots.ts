/**
 * Bot Account Cleanup Script
 * Identifies and removes bot-generated accounts from the database
 *
 * Usage:
 *   npm run cleanup:bots -- --dry-run    # Preview without making changes
 *   npm run cleanup:bots -- --execute    # Execute cleanup
 *   npm run cleanup:bots -- --execute --hard-delete  # Permanently delete
 */

import type { User } from "@prisma/client";
import { PrismaClient } from "@prisma/client";
import {
  isDisposableEmail,
  isSuspiciousEmail,
  isSuspiciousName,
} from "../src/utils/emailValidation.js";

const prisma = new PrismaClient();

interface BotAccount {
  id: string;
  email: string;
  fullName: string;
  emailVerified: boolean;
  isActive: boolean;
  createdAt: Date;
  reason: string[];
  ordersCount: number;
  reviewsCount: number;
}

/**
 * Analyze an account for bot patterns
 */
function analyzeAccount(user: Pick<User, "email" | "fullName" | "emailVerified" | "createdAt">): {
  isBot: boolean;
  reasons: string[];
} {
  const reasons: string[] = [];

  // Check disposable email
  if (isDisposableEmail(user.email)) {
    reasons.push("Disposable email domain");
  }

  // Check suspicious email pattern
  if (isSuspiciousEmail(user.email)) {
    reasons.push("Suspicious email pattern");
  }

  // Check suspicious name
  if (isSuspiciousName(user.fullName)) {
    reasons.push("Suspicious name pattern");
  }

  // Check if very old and unverified
  const daysSinceCreation = Math.floor(
    (Date.now() - user.createdAt.getTime()) / (1000 * 60 * 60 * 24),
  );
  if (!user.emailVerified && daysSinceCreation > 7) {
    reasons.push(`Unverified for ${daysSinceCreation} days`);
  }

  // Check for sequential patterns in email
  if (/^(test|user|temp)\d+@/i.test(user.email)) {
    reasons.push("Sequential email pattern");
  }

  // Check for very short names
  if (user.fullName.trim().length < 2) {
    reasons.push("Name too short");
  }

  // Check for numeric-only names
  if (/^\d+$/.test(user.fullName.trim())) {
    reasons.push("Numeric-only name");
  }

  return {
    isBot: reasons.length > 0,
    reasons,
  };
}

/**
 * Scan database for bot accounts
 */
async function scanForBots(): Promise<BotAccount[]> {
  console.log("🔍 Scanning database for bot accounts...\n");

  // Fetch all users with related counts
  const users = await prisma.user.findMany({
    include: {
      _count: {
        select: {
          orders: true,
          reviews: true,
        },
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });

  const botAccounts: BotAccount[] = [];

  for (const user of users) {
    const analysis = analyzeAccount(user);

    if (analysis.isBot) {
      botAccounts.push({
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        emailVerified: user.emailVerified,
        isActive: user.isActive,
        createdAt: user.createdAt,
        reason: analysis.reasons,
        ordersCount: user._count.orders,
        reviewsCount: user._count.reviews,
      });
    }
  }

  return botAccounts;
}

/**
 * Display bot accounts report
 */
function displayReport(botAccounts: BotAccount[]) {
  console.log("═══════════════════════════════════════════════════════════════");
  console.log(`📊 BOT ACCOUNT ANALYSIS REPORT`);
  console.log("═══════════════════════════════════════════════════════════════\n");

  if (botAccounts.length === 0) {
    console.log("✅ No bot accounts detected!\n");
    return;
  }

  console.log(`Total bot accounts found: ${botAccounts.length}\n`);

  // Group by reason
  const reasonCounts: Record<string, number> = {};
  botAccounts.forEach((bot) => {
    bot.reason.forEach((r) => {
      reasonCounts[r] = (reasonCounts[r] || 0) + 1;
    });
  });

  console.log("Detection Reasons:");
  Object.entries(reasonCounts)
    .sort((a, b) => b[1] - a[1])
    .forEach(([reason, count]) => {
      console.log(`  • ${reason}: ${count} accounts`);
    });
  console.log();

  // Categorize by risk level
  const highRisk = botAccounts.filter(
    (bot) => bot.ordersCount === 0 && bot.reviewsCount === 0 && !bot.emailVerified,
  );
  const mediumRisk = botAccounts.filter(
    (bot) =>
      bot.ordersCount === 0 &&
      bot.reviewsCount === 0 &&
      bot.emailVerified &&
      !highRisk.includes(bot),
  );
  const lowRisk = botAccounts.filter(
    (bot) =>
      (bot.ordersCount > 0 || bot.reviewsCount > 0) &&
      !highRisk.includes(bot) &&
      !mediumRisk.includes(bot),
  );

  console.log("Risk Categories:");
  console.log(`  🔴 High Risk (unverified, no activity): ${highRisk.length}`);
  console.log(`  🟡 Medium Risk (verified, no activity): ${mediumRisk.length}`);
  console.log(`  🟢 Low Risk (has orders/reviews): ${lowRisk.length}`);
  console.log();

  // Show high risk accounts in detail
  if (highRisk.length > 0) {
    console.log("High Risk Accounts (showing first 20):");
    console.log("───────────────────────────────────────────────────────────────");
    highRisk.slice(0, 20).forEach((bot, index) => {
      console.log(`${index + 1}. ${bot.email}`);
      console.log(`   Name: ${bot.fullName}`);
      console.log(`   Created: ${bot.createdAt.toISOString().split("T")[0]}`);
      console.log(`   Reasons: ${bot.reason.join(", ")}`);
      console.log(`   Active: ${bot.isActive}`);
      console.log();
    });

    if (highRisk.length > 20) {
      console.log(`... and ${highRisk.length - 20} more\n`);
    }
  }

  // Warn about accounts with activity
  if (lowRisk.length > 0) {
    console.log("⚠️  WARNING: Low risk accounts have orders or reviews!");
    console.log("These accounts match bot patterns but have user activity.");
    console.log("Manual review recommended before deletion.\n");

    console.log("Accounts with activity:");
    lowRisk.forEach((bot) => {
      console.log(`  • ${bot.email} - Orders: ${bot.ordersCount}, Reviews: ${bot.reviewsCount}`);
    });
    console.log();
  }

  console.log("═══════════════════════════════════════════════════════════════\n");
}

/**
 * Soft delete bot accounts
 */
async function softDeleteBots(botAccounts: BotAccount[]): Promise<number> {
  // Only delete high and medium risk (no orders/reviews)
  const safeToDelete = botAccounts.filter((bot) => bot.ordersCount === 0 && bot.reviewsCount === 0);

  if (safeToDelete.length === 0) {
    return 0;
  }

  const result = await prisma.user.updateMany({
    where: {
      id: {
        in: safeToDelete.map((bot) => bot.id),
      },
    },
    data: {
      isActive: false,
    },
  });

  return result.count;
}

/**
 * Hard delete bot accounts (permanent)
 */
async function hardDeleteBots(botAccounts: BotAccount[]): Promise<number> {
  // Only delete high and medium risk (no orders/reviews)
  const safeToDelete = botAccounts.filter((bot) => bot.ordersCount === 0 && bot.reviewsCount === 0);

  if (safeToDelete.length === 0) {
    return 0;
  }

  // Delete related records first
  for (const bot of safeToDelete) {
    // Delete sessions
    await prisma.session.deleteMany({
      where: { userId: bot.id },
    });

    // Delete verification tokens
    await prisma.verificationToken.deleteMany({
      where: { userId: bot.id },
    });

    // Delete password reset tokens
    await prisma.passwordResetToken.deleteMany({
      where: { userId: bot.id },
    });

    // Delete password history
    await prisma.passwordHistory.deleteMany({
      where: { userId: bot.id },
    });

    // Delete user
    await prisma.user.delete({
      where: { id: bot.id },
    });
  }

  return safeToDelete.length;
}

/**
 * Main execution
 */
async function main() {
  const args = process.argv.slice(2);
  const isDryRun = args.includes("--dry-run") || !args.includes("--execute");
  const isHardDelete = args.includes("--hard-delete");

  console.log("\n🤖 Bot Account Cleanup Tool\n");

  if (isDryRun) {
    console.log("MODE: 🔍 DRY RUN (no changes will be made)\n");
  } else if (isHardDelete) {
    console.log("MODE: 🔥 HARD DELETE (permanent removal)\n");
  } else {
    console.log("MODE: 🗑️  SOFT DELETE (set isActive = false)\n");
  }

  try {
    // Scan for bots
    const botAccounts = await scanForBots();

    // Display report
    displayReport(botAccounts);

    // Execute cleanup if not dry run
    if (!isDryRun && botAccounts.length > 0) {
      const safeToDelete = botAccounts.filter(
        (bot) => bot.ordersCount === 0 && bot.reviewsCount === 0,
      );

      if (safeToDelete.length === 0) {
        console.log("⚠️  No accounts safe to delete automatically.");
        console.log("All detected bots have orders or reviews.");
        console.log("Manual review required.\n");
        return;
      }

      console.log(
        `Proceeding to ${isHardDelete ? "permanently delete" : "soft delete"} ${safeToDelete.length} accounts...\n`,
      );

      let deletedCount = 0;
      if (isHardDelete) {
        deletedCount = await hardDeleteBots(botAccounts);
      } else {
        deletedCount = await softDeleteBots(botAccounts);
      }

      console.log(
        `✅ Successfully ${isHardDelete ? "deleted" : "deactivated"} ${deletedCount} bot accounts.\n`,
      );

      // Show what was skipped
      const skipped = botAccounts.length - deletedCount;
      if (skipped > 0) {
        console.log(`⚠️  Skipped ${skipped} accounts with orders or reviews.`);
        console.log("These require manual review.\n");
      }
    } else if (isDryRun && botAccounts.length > 0) {
      console.log("💡 To execute cleanup, run:");
      console.log("   npm run cleanup:bots -- --execute           (soft delete)");
      console.log("   npm run cleanup:bots -- --execute --hard-delete  (permanent)\n");
    }
  } catch (error) {
    console.error("❌ Error during cleanup:", error);
    throw error;
  } finally {
    await prisma.$disconnect();
  }
}

// Run the script
main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
