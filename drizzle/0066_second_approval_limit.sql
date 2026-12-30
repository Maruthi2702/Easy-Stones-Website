ALTER TABLE "roles" ADD COLUMN "second_approval_cents" integer DEFAULT 15000 NOT NULL;--> statement-breakpoint
ALTER TABLE "card_expenses" ADD COLUMN "second_limit_cents" integer;--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_second_approval_cents_range" CHECK ("roles"."second_approval_cents" >= 0 and "roles"."second_approval_cents" <= 10000000 and "roles"."second_approval_cents" % 100 = 0);--> statement-breakpoint
-- Receipts already sent for approval were judged by $150.00 (the one limit before limits were per role): keep them so.
-- Receipts not sent yet stay empty and save their cardholder's role's limit when they are (src/utils/secondApprovalLimit.ts).
UPDATE "card_expenses" SET "second_limit_cents" = 15000 WHERE "status" IN ('waiting', 'approved') AND "second_limit_cents" IS NULL;
