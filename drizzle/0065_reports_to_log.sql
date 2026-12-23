CREATE TABLE "reports_to_log" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"from_id" text DEFAULT '' NOT NULL,
	"from_name" text DEFAULT '' NOT NULL,
	"to_id" text DEFAULT '' NOT NULL,
	"to_name" text DEFAULT '' NOT NULL,
	"by_id" text DEFAULT '' NOT NULL,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reports_to_log_id_format" CHECK ("id" ~ '^[0-9a-f]{24}$')
);
--> statement-breakpoint
CREATE INDEX "reports_to_log_user_at_idx" ON "reports_to_log" USING btree ("user_id","at");