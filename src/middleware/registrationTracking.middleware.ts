/**
 * Registration Pattern Tracking Middleware
 * Detects suspicious registration patterns to identify bot attacks
 */

import { Request, Response, NextFunction } from 'express';
import { prisma } from '@config/database.js';
import { BadRequestError } from '@utils/errors.js';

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
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string') {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

/**
 * Check if emails match bot patterns (similar structure from same IP)
 */
function hasSuspiciousEmailPattern(emails: string[]): boolean {
  if (emails.length < SUSPICIOUS_PATTERN_THRESHOLD) {
    return false;
  }

  // Extract email patterns (username structure)
  const patterns = emails.map(email => {
    const [username] = email.split('@');

    // Check for sequential numbers (user1, user2, user3)
    const sequentialMatch = username.match(/^([a-z]+)(\d+)$/i);
    if (sequentialMatch) {
      return sequentialMatch[1]; // Return base pattern without number
    }

    // Check for similar length random strings
    if (username.length > 8 && /^[a-z]{8,}$/i.test(username)) {
      return 'random-string';
    }

    return username;
  });

  // Count pattern occurrences
  const patternCounts = new Map<string, number>();
  patterns.forEach(pattern => {
    patternCounts.set(pattern, (patternCounts.get(pattern) || 0) + 1);
  });

  // If any pattern repeats >= threshold, it's suspicious
  return Array.from(patternCounts.values()).some(count => count >= SUSPICIOUS_PATTERN_THRESHOLD);
}

/**
 * Track registration attempts and detect suspicious patterns
 */
export async function trackRegistration(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const ip = getClientIp(req);
    const email = req.body.email?.toLowerCase();

    if (!email) {
      return next(); // Let validation middleware handle missing email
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
    tracking.timestamps = tracking.timestamps.filter(ts => ts > oneDayAgo);

    // Count recent registrations
    const recentHour = tracking.timestamps.filter(ts => ts > oneHourAgo).length;
    const recentDay = tracking.timestamps.length;

    // Check database for additional verification
    const dbRecentHour = await prisma.user.count({
      where: {
        createdAt: { gte: oneHourAgo },
        // Note: We don't have IP stored in User model, this is just for verified accounts
      },
    });

    // Log suspicious activity
    if (recentHour >= MAX_REGISTRATIONS_PER_IP_HOUR - 1) {
      console.warn('[Registration Tracking] High frequency detected:', {
        ip,
        recentHour: recentHour + 1,
        recentDay: recentDay + 1,
        email,
        timestamp: now.toISOString(),
      });
    }

    // Check for rate limit violations
    if (recentHour >= MAX_REGISTRATIONS_PER_IP_HOUR) {
      console.error('[Registration Tracking] Hourly limit exceeded:', {
        ip,
        count: recentHour + 1,
        limit: MAX_REGISTRATIONS_PER_IP_HOUR,
        email,
      });
      throw new BadRequestError(
        'Too many registration attempts from your location. Please try again later.'
      );
    }

    if (recentDay >= MAX_REGISTRATIONS_PER_IP_DAY) {
      console.error('[Registration Tracking] Daily limit exceeded:', {
        ip,
        count: recentDay + 1,
        limit: MAX_REGISTRATIONS_PER_IP_DAY,
        email,
      });
      throw new BadRequestError(
        'Registration limit reached for today. Please try again tomorrow.'
      );
    }

    // Check for suspicious email patterns
    tracking.emails.push(email);
    if (tracking.emails.length > 10) {
      tracking.emails = tracking.emails.slice(-10); // Keep last 10
    }

    if (hasSuspiciousEmailPattern(tracking.emails)) {
      console.error('[Registration Tracking] Suspicious email pattern detected:', {
        ip,
        emails: tracking.emails,
        pattern: 'sequential or similar emails',
      });
      throw new BadRequestError(
        'Suspicious registration pattern detected. Please contact support if you believe this is an error.'
      );
    }

    // Update tracking
    tracking.timestamps.push(now);
    tracking.count++;

    // Log legitimate registration attempt
    console.log('[Registration Tracking] Attempt logged:', {
      ip,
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
    tracking.timestamps = tracking.timestamps.filter(ts => ts > oneDayAgo);

    if (tracking.timestamps.length === 0) {
      registrationCache.delete(ip);
    }
  }

  console.log('[Registration Tracking] Cache cleaned, active IPs:', registrationCache.size);
}

// Run cleanup every hour
setInterval(cleanupTrackingCache, 60 * 60 * 1000);
