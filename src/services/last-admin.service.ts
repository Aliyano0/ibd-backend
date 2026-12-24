import type { Prisma } from "@prisma/client";

/**
 * The active admins, locked until the transaction ends (spec 071). `ORDER BY` keeps the lock order the same for
 * everyone, so two of these cannot block each other for ever.
 */
export const lockActiveAdmins = async (tx: Prisma.TransactionClient): Promise<string[]> => {
  const admins = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "users"
    WHERE "role" = 'ADMIN' AND "isActive" = true
    ORDER BY "id"
    FOR NO KEY UPDATE`;
  return admins.map((admin) => admin.id);
};

/**
 * Whether the shop has an active admin besides this person (specs 048 and 071). Ask inside the transaction that then
 * takes the rights away: two admins removing each other at the same moment are handled one after the other, and the
 * second finds that nobody else is left.
 */
export const hasOtherActiveAdmin = async (
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<boolean> => (await lockActiveAdmins(tx)).some((id) => id !== userId);
