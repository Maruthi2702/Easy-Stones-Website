CREATE TABLE "weekly_report_ai_usage" (
	"id" text PRIMARY KEY NOT NULL,
	"report_id" text NOT NULL,
	"user_id" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"model" text DEFAULT '' NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
	"ms" integer DEFAULT 0 NOT NULL,
	"outcome" text NOT NULL,
	"points_kept" integer DEFAULT 0 NOT NULL,
	"points_dropped" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "weekly_report_ai_usage_id_format" CHECK ("id" ~ '^[0-9a-f]{24}$')
);
--> statement-breakpoint
CREATE TABLE "weekly_report_log" (
	"id" text PRIMARY KEY NOT NULL,
	"report_id" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"by_id" text DEFAULT '' NOT NULL,
	"by_name" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	CONSTRAINT "weekly_report_log_id_format" CHECK ("id" ~ '^[0-9a-f]{24}$')
);
--> statement-breakpoint
CREATE TABLE "weekly_report_reminders" (
	"user_id" text NOT NULL,
	"week_start" date NOT NULL,
	"kind" text NOT NULL,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "weekly_report_reminders_user_id_week_start_kind_pk" PRIMARY KEY("user_id","week_start","kind"),
	CONSTRAINT "weekly_report_reminders_kind" CHECK ("weekly_report_reminders"."kind" in ('rep_saturday', 'manager_monday'))
);
--> statement-breakpoint
CREATE TABLE "weekly_reports" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"week_start" date NOT NULL,
	"week_end" date NOT NULL,
	"branch" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"sections" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"dismissed" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"facts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"draft_state" text DEFAULT 'none' NOT NULL,
	"draft_started_at" timestamp with time zone,
	"draft_token" text DEFAULT '' NOT NULL,
	"draft_source" text DEFAULT '' NOT NULL,
	"draft_note" text DEFAULT '' NOT NULL,
	"recipients" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sent_at" timestamp with time zone,
	"sent_late" boolean DEFAULT false NOT NULL,
	"sending_at" timestamp with time zone,
	"read_at" timestamp with time zone,
	"reopened_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "weekly_reports_id_format" CHECK ("id" ~ '^[0-9a-f]{24}$'),
	CONSTRAINT "weekly_reports_status" CHECK ("status" in ('draft', 'sent')),
	CONSTRAINT "weekly_reports_draft_state" CHECK ("draft_state" in ('none', 'running', 'done', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "reports_to_id" text;--> statement-breakpoint
ALTER TABLE "weekly_report_ai_usage" ADD CONSTRAINT "weekly_report_ai_usage_report_id_weekly_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."weekly_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekly_report_log" ADD CONSTRAINT "weekly_report_log_report_id_weekly_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."weekly_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "weekly_report_ai_usage_at_idx" ON "weekly_report_ai_usage" USING btree ("at");--> statement-breakpoint
CREATE INDEX "weekly_report_log_report_idx" ON "weekly_report_log" USING btree ("report_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "weekly_reports_user_week_key" ON "weekly_reports" USING btree ("user_id","week_start");--> statement-breakpoint
CREATE INDEX "weekly_reports_week_status_idx" ON "weekly_reports" USING btree ("week_start","status");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_reports_to_id_users_id_fk" FOREIGN KEY ("reports_to_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_reports_to_not_self" CHECK ("users"."reports_to_id" is null or "users"."reports_to_id" <> "users"."id");