-- Spec 048: MODERATOR role (can see the dashboard and work orders; no catalogue/settings/user rights).
-- Additive: existing USER/ADMIN rows are untouched. The new value is not used inside this migration.
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'MODERATOR';
