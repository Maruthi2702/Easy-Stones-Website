ALTER TABLE "card_statement_imports" ADD COLUMN "statement_month" text;--> statement-breakpoint
ALTER TABLE "card_statement_lines" ADD COLUMN "statement_month" text;--> statement-breakpoint
CREATE INDEX "card_statement_lines_month_idx" ON "card_statement_lines" USING btree ("issuer","statement_month");