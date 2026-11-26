/**
 * Signed-in users for HTTP tests. The token comes from the app's own signer, so `authenticate` and the role checks run
 * for real. Login itself is covered elsewhere: these suites only need to *be* someone, and logging in through the API
 * would spend the login rate limit.
 */
import { generateAccessToken } from "@config/jwt.js";
import DatabaseClient from "@config/database.js";
import type { UserRole } from "@/src/types/common.types.js";

export interface TestUser {
  id: string;
  /** Ready for `.set("Authorization", user.bearer)`. */
  bearer: string;
  token: string;
}

export const createTestUser = async (role: UserRole, email: string): Promise<TestUser> => {
  const prisma = await DatabaseClient.connect();
  const user = await prisma.user.upsert({
    where: { email },
    update: { role, isActive: true },
    create: { email, fullName: `Test ${role}`, role, emailVerified: true },
  });
  const token = generateAccessToken({ id: user.id, email: user.email, role });
  return { id: user.id, token, bearer: `Bearer ${token}` };
};
