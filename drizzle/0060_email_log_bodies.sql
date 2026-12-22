CREATE TABLE "email_log_bodies" (
	"id" text PRIMARY KEY NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"html" text DEFAULT '' NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"truncated" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "email_log" ADD COLUMN "body_id" text;--> statement-breakpoint
ALTER TABLE "email_log" ADD COLUMN "body_state" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
CREATE INDEX "email_log_bodies_sent_at_idx" ON "email_log_bodies" USING btree ("sent_at");--> statement-breakpoint
ALTER TABLE "email_log" ADD CONSTRAINT "email_log_body_state" CHECK ("body_state" in ('none', 'kept', 'withheld'));