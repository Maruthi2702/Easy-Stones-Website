CREATE TABLE "email_log" (
	"id" text PRIMARY KEY NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"to_address" text NOT NULL,
	"role" text DEFAULT 'to' NOT NULL,
	"subject" text DEFAULT '' NOT NULL,
	"kind" text DEFAULT 'other' NOT NULL,
	"result" text NOT NULL,
	"error" text DEFAULT '' NOT NULL,
	"runtime" text DEFAULT '' NOT NULL,
	CONSTRAINT "email_log_role" CHECK ("role" in ('to', 'cc')),
	CONSTRAINT "email_log_result" CHECK ("result" in ('sent', 'sent_backup', 'failed'))
);
--> statement-breakpoint
CREATE INDEX "email_log_sent_at_idx" ON "email_log" USING btree ("sent_at");--> statement-breakpoint
CREATE INDEX "email_log_kind_sent_at_idx" ON "email_log" USING btree ("kind","sent_at");--> statement-breakpoint
CREATE INDEX "email_log_address_sent_at_idx" ON "email_log" USING btree ("to_address","sent_at");