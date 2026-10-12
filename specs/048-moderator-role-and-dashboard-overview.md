# 048 — MODERATOR role and the dashboard overview endpoint

**Status**: ✅ **Implemented 2026-10-12 on branch `045-homepage-support-apis`** (uncommitted) — migrated on the **dev DB only**; production `prisma migrate deploy` is a separate approved step.
**Docs:** [API reference](./048-moderator-role-and-dashboard-overview-API.md) · [test cases](./048-moderator-role-and-dashboard-overview-TEST-CASES.md)
**Related:** frontend `ibd-frontend/specs/045-ux-fixes-batch-1.md` §8 (Phase 6) · PRD FR-ADMIN-020…022

## 1. Why
The owner decided (2026-10-11): customers and ordinary staff must not see the dashboard; a role beside `ADMIN` — **MODERATOR** — should. A moderator works the orders; they must not be able to change what the shop sells or how it runs.

## 2. Role model
`UserRole` gains `MODERATOR` (additive migration `20261012100000_moderator_role`; existing rows untouched). The role travels in the JWT like the others, so a role change reaches a signed-in user when their access token is next issued (login/refresh), not instantly — documented, acceptable for this shop size.

### Permissions (proposed 2026-10-11, built as proposed — adjust by moving a route between the two groups)
| | USER | MODERATOR | ADMIN |
|---|:-:|:-:|:-:|
| Dashboard stats, **new overview**, reports, low-stock list | – | ✅ | ✅ |
| List/open any order, change order status (not *REFUNDED*), mark COD payment collected (not *REFUNDED*), cancel | – | ✅ | ✅ |
| Verify / reject bank-transfer payments, pending list, history | – | ✅ | ✅ |
| Mark a gift-wrapped line as wrapped | – | ✅ | ✅ |
| See inactive products in lists/details (read) | – | ✅ | ✅ |
| Create/edit/delete products, variants, images, inventory, categories | – | – | ✅ |
| Users and roles, shipping methods, promo codes, **features**, reviews moderation | – | – | ✅ |
| Mark an order / payment **REFUNDED** | – | – | ✅ |

Enforcement is on the server per route (`requireStaff` / `requireRole('ADMIN','MODERATOR')` for the staff group, `requireAdmin` / `requireRole('ADMIN')` for the rest); the frontend only hides what the server would refuse.

## 3. Implementation
- `src/types/common.types.ts` (`UserRole`, `STAFF_ROLES`), `config/jwt.ts`, `utils/constants.ts`, validators (`role` enums).
- `middleware/auth.middleware.ts`: **`requireStaff`** (ADMIN or MODERATOR, else 401/403).
- `routes/admin.routes.ts`: `router.use(authenticate)`; the staff-readable routes (`/dashboard/stats`, `/dashboard/overview`, `/products/low-stock`, `/reports`) are declared **before** `router.use(requireRole('ADMIN'))`, everything after is admin-only (Express runs middleware in declaration order — a comment marks the line).
- `routes/order.routes.ts` and `payment.routes.ts` (verification group) use `requireStaff`.
- `utils/admin-request.ts`: `isStaffRequest` (read-only reveals: inactive products, any customer's order).
- Controllers: `REFUNDED` order status and payment status are admin-only (403 *"Only an admin can mark …"*).
- **Last-admin guard** (`admin.service.updateUserRole`): demoting the only active admin is refused (403) — otherwise nobody could reach Users/Features again except through the database. (Deactivating the last admin was already refused.)

## 4. Dashboard overview — `GET /admin/dashboard/overview?days=7|30`
One call for the new admin dashboard (`services/dashboard-overview.service.ts`):
- **attention** (all-time, *not* limited to a reporting period — the old stats only counted the current month): bank-transfer receipts to verify (`PENDING` + `BANK_TRANSFER`), confirmed orders waiting (`CONFIRMED`), orders with gift wrap still to do, low-stock and out-of-stock product counts.
- **today / yesterday**: orders and sales (statuses that count as sales: confirmed, processing, shipped, delivered — the same rule as the old stats).
- **trend**: one row per day for 7 or 30 days, empty days as zero.
- latest 8 orders (short number, customer, items, total, status), best sellers (30 days), 5 emptiest products, registered-account count and guest orders in 30 days.
- **Karachi days**: "today" and the daily buckets use UTC+5 (the server runs in UTC in production, where a plain day would roll over at 05:00 for the owner). The SQL buckets `createdAt + 5h` on the stored UTC timestamp (independent of the session time zone).

### "Total customers 0" explained
The old dashboard counted accounts with role `USER` only. On the dev DB all 5 accounts are admins and 78 of 84 orders are guest orders, so 0 was correct but misleading. The overview reports **registered accounts** and **guest orders (30 days)** separately.

## 5. Also fixed
`order.service.ts`: an order whose address was stored as a JSON *object* (written by fixtures/scripts rather than `createOrder`, which stores a JSON string) made `JSON.parse` throw and the **whole admin order list answer 500**. `parseAddress` accepts both. Found while testing the moderator.

## 6. Security
- A customer token gets 403 on every admin route; no token 401 (matrix test).
- A moderator cannot reach user/role management, so cannot promote themselves; promotion is an admin action and the frontend lists the roles in the Users screen.
- Role changes are logged by the existing admin audit logging; last-admin guard prevents lock-out.

## 7. Rollout
`prisma migrate deploy` (one `ALTER TYPE … ADD VALUE`, safe on a live table) with the backend. Then in Admin → Users promote the staff member. No data migration.
