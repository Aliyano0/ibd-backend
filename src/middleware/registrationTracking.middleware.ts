/**
 * Registration Pattern Tracking Middleware
 * Detects suspicious registration patterns to identify bot attacks
 */

import type { Request, Response, NextFunction } from "express";
import { BadRequestError } from "@utils/errors.js";
import logger from "@utils/logger.js";
import { ipForLog } from "@utils/ip-for-log.js";

// Configuration
const MAX_REGISTRATIONS_PER_IP_HOUR = 5;
const MAX_REGISTRATIONS_PER_IP_DAY = 10;
const SUSPICIOUS_PATTERN_THRESHOLD = 3; // Similar emails from same IP

interface RegistrationPattern {
  ip: string;
  count: number;
  emails: string[];
  timestamps: Date[];
}

// In-memory cache for tracking (resets on server restart)
const registrationCache = new Map<string, RegistrationPattern>();

/**
 * Get client IP address from request
 */
function getClientIp(req: Request): string {
  // Spec 051: a signed storefront call carries the visitor's address. Anything else keeps the earlier behaviour.
  if (req.callerContext?.kind === "visitor") return req.callerContext.ip;
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return forwarded.split(",")[0]!.trim();
  }
  return req.ip ?? req.socket?.remoteAddress ?? "unknown";
}

/**
 * Check if emails match bot patterns (similar structure from same IP)
 */
function hasSuspiciousEmailPattern(emails: string[]): boolean {
  if (emails.length < SUSPICIOUS_PATTERN_THRESHOLD) {
    return false;
  }

  // Extract email patterns (username structure)
  const patterns = emails.map((email) => {
    const [username = ""] = email.split("@");

    if (!username) {
      return "invalid";
    }

    // Check for sequential numbers (user1, user2, user3)
    const sequentialMatch = username.match(/^([a-z]+)(\d+)$/i);
    if (sequentialMatch && sequentialMatch[1]) {
      return sequentialMatch[1]; // Return base pattern without number
    }

    // Check for similar length random strings
    if (username.length > 8 && /^[a-z]{8,}$/i.test(username)) {
      return "random-string";
    }

    return username;
  });

  // Count pattern occurrences
  const patternCounts = new Map<string, number>();
  patterns.forEach((pattern) => {
    patternCounts.set(pattern, (patternCounts.get(pattern) || 0) + 1);
  });

  // If any pattern repeats >= threshold, it's suspicious
  return Array.from(patternCounts.values()).some((count) => count >= SUSPICIOUS_PATTERN_THRESHOLD);
}

/**
 * Track registration attempts and detect suspicious patterns
 */
export async function trackRegistration(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const ip = getClientIp(req);
    // Runs before validation: there may be no body at all (Express 5 leaves it undefined), or the email may not be
    // text. Either used to throw here and answer 500.
    const rawEmail: unknown = (req.body as { email?: unknown } | undefined)?.email;
    const email = typeof rawEmail === "string" ? rawEmail.toLowerCase() : "";

    if (!email) {
      return next(); // Let validation middleware handle a missing or invalid email
    }

    const now = new Date();
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    // Get or create tracking entry
    let tracking = registrationCache.get(ip);
    if (!tracking) {
      tracking = { ip, count: 0, emails: [], timestamps: [] };
      registrationCache.set(ip, tracking);
    }

    // Clean old timestamps
    tracking.timestamps = tracking.timestamps.filter((ts) => ts > oneDayAgo);

    // Count recent registrations
    const recentHour = tracking.timestamps.filter((ts) => ts > oneHourAgo).length;
    const recentDay = tracking.timestamps.length;

    // Log suspicious activity.
    // These used `console.*`, which bypasses Winston entirely — and therefore
    // bypassed every redaction rule too, writing attempted registration emails
    // (and IPs) to stdout unscrubbed. The logger's `email` rule masks the address
    // now, so an operator sees the shape of the abuse without the data.
    if (recentHour >= MAX_REGISTRATIONS_PER_IP_HOUR - 1) {
      logger.warn("[Registration Tracking] High frequency detected", {
        ip: ipForLog(ip),
        recentHour: recentHour + 1,
        recentDay: recentDay + 1,
        email,
        timestamp: now.toISOString(),
      });
    }

    // Check for rate limit violations
    if (recentHour >= MAX_REGISTRATIONS_PER_IP_HOUR) {
      logger.error("[Registration Tracking] Hourly limit exceeded", {
        ip: ipForLog(ip),
        count: recentHour + 1,
        limit: MAX_REGISTRATIONS_PER_IP_HOUR,
        email,
      });
      throw new BadRequestError(
        "Too many registration attempts from your location. Please try again later.",
      );
    }

    if (recentDay >= MAX_REGISTRATIONS_PER_IP_DAY) {
      logger.error("[Registration Tracking] Daily limit exceeded", {
        ip: ipForLog(ip),
        count: recentDay + 1,
        limit: MAX_REGISTRATIONS_PER_IP_DAY,
        email,
      });
      throw new BadRequestError("Registration limit reached for today. Please try again tomorrow.");
    }

    // Check for suspicious email patterns
    tracking.emails.push(email);
    if (tracking.emails.length > 10) {
      tracking.emails = tracking.emails.slice(-10); // Keep last 10
    }

    if (hasSuspiciousEmailPattern(tracking.emails)) {
      logger.error("[Registration Tracking] Suspicious email pattern detected", {
        ip: ipForLog(ip),
        emails: tracking.emails,
        pattern: "sequential or similar emails",
      });
      throw new BadRequestError(
        "Suspicious registration pattern detected. Please contact support if you believe this is an error.",
      );
    }

    // Update tracking
    tracking.timestamps.push(now);
    tracking.count++;

    // Log legitimate registration attempt
    logger.info("[Registration Tracking] Attempt logged", {
      ip: ipForLog(ip),
      email,
      hourlyCount: recentHour + 1,
      dailyCount: recentDay + 1,
    });

    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Cleanup old tracking data (call periodically)
 */
export function cleanupTrackingCache(): void {
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

  for (const [ip, tracking] of registrationCache.entries()) {
    // Remove entries with no recent activity
    tracking.timestamps = tracking.timestamps.filter((ts) => ts > oneDayAgo);

    if (tracking.timestamps.length === 0) {
      registrationCache.delete(ip);
    }
  }

  logger.debug("[Registration Tracking] Cache cleaned", { activeIps: registrationCache.size });
}

// Run cleanup every hour. `unref` so this timer alone never keeps the process alive.
setInterval(cleanupTrackingCache, 60 * 60 * 1000).unref();
