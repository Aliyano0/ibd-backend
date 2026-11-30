/**
 * Spec 053 §3: `authenticate` now reads the user row (role, active, tokenVersion)
 * as well as verifying the JWT. Route-guard suites mint tokens without creating a
 * user and never touch the database, so they install this stub BEFORE importing
 * the app/routers (ESM static imports are linked too early for a mock).
 *
 * With a real test database this changes nothing: it is imported only by those
 * route-guard suites. No Prisma model other than `user.findUnique` is stubbed,
 * so a suite that unexpectedly reaches a handler still fails loudly.
 */
import { jest } from "@jest/globals";
import type { UserRole } from "../../src/types/common.types.js";

export const installNoDbAuthStub = (): void => {
  jest.unstable_mockModule("@config/database.js", () => ({
    default: {
      connect: async () => undefined,
      disconnect: async () => undefined,
      getInstance: () => ({}),
      isConnected: () => false,
    },
    prisma: {
      user: {
        findUnique: async ({ where }: { where: { id?: string } }) => {
          const id = where.id || "stub-user";
          // Test ids embed the role: access-test-ADMIN, upload-USER, u-MODERATOR, …
          const role: UserRole = id.endsWith("ADMIN")
            ? "ADMIN"
            : id.endsWith("MODERATOR")
              ? "MODERATOR"
              : "USER";
          return {
            id,
            email: `${role.toLowerCase()}@example.test`,
            role,
            tokenVersion: 0,
            isActive: true,
          };
        },
      },
    },
  }));
};
