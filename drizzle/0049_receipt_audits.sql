CREATE TABLE "card_receipt_audits" (
	"id" text PRIMARY KEY NOT NULL,
	"requested_by" text NOT NULL,
	"requested_by_name" text DEFAULT '' NOT NULL,
	"from_day" date NOT NULL,
	"to_day" date NOT NULL,
	"bank" text DEFAULT '' NOT NULL,
	"include_voided" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"plan" jsonb NOT NULL,
	"parts" jsonb NOT NULL,
	"total_files" integer DEFAULT 0 NOT NULL,
	"total_bytes" bigint DEFAULT 0 NOT NULL,
	"done_files" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text DEFAULT '' NOT NULL,
	"lease_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ready_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	CONSTRAINT "card_receipt_audits_status" CHECK ("status" in ('queued', 'working', 'ready', 'failed'))
);
--> statement-breakpoint
CREATE INDEX "card_receipt_audits_requested_by_idx" ON "card_receipt_audits" USING btree ("requested_by","created_at");--> statement-breakpoint
CREATE INDEX "card_receipt_audits_status_idx" ON "card_receipt_audits" USING btree ("status");