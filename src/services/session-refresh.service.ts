import { randomUUID } from "crypto";
import { prisma } from "@config/database.js";
import {
  generateAccessToken,
  generateReplacementRefreshToken,
  readRefreshTokenSession,
} from "@config/jwt.js";
import { setCachedSessionLive } from "@utils/auth-user-cache.js";
import { ERROR_CODES } from "@utils/constants.js";
import { UnauthorizedError } from "@utils/errors.js";
import logger from "@utils/logger.js";
import { hashToken } from "@utils/token-hash.js";

/** Calls that left the browser together may still carry the token that was just replaced. */
export const PARALLEL_CALLS_MS = 60_000;

/** A page of the admin area renews many times at once, and those calls wait for each other. */
const LOCK_WAIT_MS = 15_000;

/** The login a refresh token belongs to. Tokens made before spec 071 do not name it and are found by their hash. */
export const findSessionId = async (refreshToken: string): Promise<string | null> => {
  const named = readRefreshTokenSession(refreshToken);
  if (named) return named;
  const found = await prisma.session.findFirst({
    where: { OR: [{ refreshTokenHash: hashToken(refreshToken) }, { refreshToken }] },
    select: { id: true },
  });
  return found?.id ?? null;
};

/** Ends one login: its refresh tokens, and its access tokens at once (spec 071 §1). */
export const endSession = async (sessionId: string): Promise<void> => {
  await prisma.session.deleteMany({ where: { id: sessionId } });
  setCachedSessionLive(sessionId, false);
};

type Refusal = "gone" | "expired" | "inactive" | "reused";
type Refreshed = { accessToken: string; refreshToken?: string };

/**
 * A new access token and, with `rotate`, a new refresh token (spec 071 §3).
 *
 * Only a caller that can save the new token asks for one. An answer can still get lost on its way to the browser, so the
 * old token keeps working until the new one is used; that use is the proof that it was saved. After that, or once
 * another successor was made, an old token means that two parties hold this login: it is ended.
 */
const refreshLocked = (
  sessionId: string,
  refreshToken: string,
  rotate: boolean,
): Promise<Refreshed | Refusal> =>
  prisma.$transaction(
    async (tx) => {
      // One refresh of a login at a time, so parallel calls agree on one successor
      await tx.$queryRaw`SELECT "id" FROM "sessions" WHERE "id" = ${sessionId} FOR UPDATE`;
      const session = await tx.session.findUnique({
        where: { id: sessionId },
        include: {
          user: {
            select: { id: true, email: true, role: true, tokenVersion: true, isActive: true },
          },
        },
      });
      if (!session) return "gone";
      if (session.expiresAt < new Date()) return "expired";
      if (!session.user.isActive) return "inactive";

      const now = new Date();
      const isRecent = (at: Date | null) =>
        at !== null && now.getTime() - at.getTime() < PARALLEL_CALLS_MS;
      const replacement = (tokenId: string, issuedAt: Date) =>
        generateReplacementRefreshToken({
          userId: session.userId,
          sessionId,
          tokenId,
          issuedAt,
          expiresAt: session.expiresAt,
        });

      const hash = hashToken(refreshToken);
      const next =
        session.nextTokenId && session.nextIssuedAt
          ? replacement(session.nextTokenId, session.nextIssuedAt)
          : null;
      const isCurrent = session.refreshTokenHash === hash || session.refreshToken === refreshToken;
      const isNext = next !== null && next === refreshToken;
      const isJustReplaced = session.previousTokenHash === hash && isRecent(session.confirmedAt);
      if (!isCurrent && !isNext && !isJustReplaced) return "reused";

      const accessToken = generateAccessToken({
        id: session.user.id,
        email: session.user.email,
        role: session.user.role,
        tokenVersion: session.user.tokenVersion,
        sessionId,
      });

      // The browser has the new token: from here on it is the current one
      const confirmed = isNext
        ? {
            refreshToken: null,
            refreshTokenHash: hash,
            previousTokenHash: session.refreshTokenHash,
            confirmedAt: now,
            nextTokenId: null,
            nextIssuedAt: null,
          }
        : null;

      if (!rotate || isJustReplaced) {
        if (confirmed) await tx.session.update({ where: { id: sessionId }, data: confirmed });
        return { accessToken };
      }
      if (isCurrent && next && isRecent(session.nextIssuedAt)) {
        return { accessToken, refreshToken: next };
      }

      const tokenId = randomUUID();
      await tx.session.update({
        where: { id: sessionId },
        data: { ...confirmed, nextTokenId: tokenId, nextIssuedAt: now },
      });
      return { accessToken, refreshToken: replacement(tokenId, now) };
    },
    { timeout: LOCK_WAIT_MS },
  );

/**
 * Refresh access token using refresh token
 */
export const refreshAccessToken = async (
  refreshToken: string,
  options: { rotate?: boolean } = {},
): Promise<Refreshed> => {
  const sessionId = await findSessionId(refreshToken);
  const result = sessionId
    ? await refreshLocked(sessionId, refreshToken, options.rotate === true)
    : "gone";
  if (typeof result === "object") return result;

  if (result === "inactive") throw new UnauthorizedError("Account is deactivated");
  if (sessionId && result === "expired") {
    await endSession(sessionId);
    throw new UnauthorizedError("Refresh token has expired. Please log in again.");
  }
  if (sessionId && result === "reused") {
    await endSession(sessionId);
    logger.warn("[Security] A replaced refresh token was used again; the login was ended", {
      sessionId,
    });
    throw new UnauthorizedError("Session is no longer valid", ERROR_CODES.TOKEN_REVOKED);
  }
  throw new UnauthorizedError("Invalid refresh token");
};
