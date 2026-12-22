ALTER TABLE "email_log" ADD COLUMN "message_id" text;--> statement-breakpoint
CREATE INDEX "email_log_message_idx" ON "email_log" USING btree ("message_id");