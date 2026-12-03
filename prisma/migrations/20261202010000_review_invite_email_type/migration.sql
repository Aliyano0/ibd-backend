-- Spec 056 §5 — review invite emails get their own type so the daily cap can count them.
ALTER TYPE "EmailType" ADD VALUE 'REVIEW_INVITE';
