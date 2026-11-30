import { prisma } from "@config/database.js";
import { dropCachedAuthUser } from "@utils/auth-user-cache.js";

/**
 * Spec 053 §3. End every login for a user: raise tokenVersion so access tokens
 * (which are verified without the database) are refused by `authenticate`, and
 * delete the refresh sessions so a refresh cannot mint a new access token.
 *
 * Used by logout-everywhere, password reset, both password-change paths, role
 * changes, deactivation and account deletion. Single-device logout deliberately
 * does not call this: it only removes one session.
 */
export const revokeUserTokens = async (userId: string): Promise<void> => {
  await prisma.user.update({
    where: { id: userId },
    data: { tokenVersion: { increment: 1 } },
  });
  await prisma.session.deleteMany({ where: { userId } });
  dropCachedAuthUser(userId);
};
