import { randomBytes } from "node:crypto";
import { prisma } from "@config/database.js";
import { UnauthorizedError } from "@utils/errors.js";
import { hashToken } from "@utils/token-hash.js";
import { startSession } from "@services/auth.service.js";

/**
 * Spec 065: carrying a Google sign-in from the backend's host to the storefront's server.
 *
 * The tokens used to travel in cookies set on the backend's host, which the storefront's host never receives. Now the
 * callback stores a one-time code (only its hash) and sends the browser to the storefront with it; the storefront's
 * server exchanges it, once, for the session. No session exists until the exchange, and no token is stored at rest.
 */
export const HANDOFF_LIFETIME_MS = 60 * 1000;

/** The same answer for an unknown, a used and an expired code: nothing tells them apart. */
const REFUSED = "Invalid or expired code";

/** Store a one-time code for this user and return it. Its hash is all that is kept. */
export const createOAuthHandoff = async (userId: string, returnTo: string): Promise<string> => {
  const code = randomBytes(32).toString("base64url");
  const now = new Date();

  // Housekeeping: a row is useless after its minute, used or not.
  await prisma.oauthHandoff.deleteMany({ where: { expiresAt: { lt: now } } });
  await prisma.oauthHandoff.create({
    data: {
      codeHash: hashToken(code),
      userId,
      returnTo,
      expiresAt: new Date(now.getTime() + HANDOFF_LIFETIME_MS),
    },
  });

  return code;
};

/**
 * Trade a code for the session. The claim is one atomic update, so two requests with the same code cannot both win:
 * exactly one row changed means this caller holds the code.
 */
export const exchangeOAuthHandoff = async (code: string) => {
  const codeHash = hashToken(code);
  const now = new Date();

  const claimed = await prisma.oauthHandoff.updateMany({
    where: { codeHash, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (claimed.count !== 1) throw new UnauthorizedError(REFUSED);

  const handoff = await prisma.oauthHandoff.findUnique({
    where: { codeHash },
    include: { user: true },
  });
  // An account switched off during the minute is refused like any other bad code.
  if (!handoff || !handoff.user.isActive) throw new UnauthorizedError(REFUSED);

  const { accessToken, refreshToken } = await startSession(handoff.user);
  const { password: _password, ...user } = handoff.user;
  return { accessToken, refreshToken, user, returnTo: handoff.returnTo };
};
