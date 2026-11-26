/**
 * Sends the daily monitoring digest immediately (spec 041 §13).
 *
 * The job normally runs at 03:05 Asia/Karachi from `src/jobs/index.ts`. This script exists so
 * the *same* code path can be run on demand — to see what the digest looks like before
 * trusting it, after changing a query, or when verifying that email delivery still works.
 *
 *   cd ibd-backend
 *   npx tsx scripts/send-ops-digest.ts
 *
 * It really sends (to OPS_DIGEST_RECIPIENTS, falling back to ADMIN_EMAIL) through the app's
 * configured provider, so it needs the same `.env` the API uses. To exercise the whole path
 * without sending, run it with `OPS_DIGEST_ENABLED=false`.
 */

import "dotenv/config";
import { sendOpsDigest } from "../src/jobs/ops-digest.job.js";
import logger from "../src/utils/logger.js";

logger.info("[OpsDigest] Manual run requested (scripts/send-ops-digest.ts)");

await sendOpsDigest();
