CREATE TABLE "visit_cadence_log" (
	"id" text PRIMARY KEY NOT NULL,
	"location" text DEFAULT '' NOT NULL,
	"customer_id" text,
	"kind" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"detail" jsonb,
	"by_name" text DEFAULT '' NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "visit_cadence_overrides" (
	"customer_id" text PRIMARY KEY NOT NULL,
	"mode" text NOT NULL,
	"weeks" smallint,
	"until" date,
	"reason" text DEFAULT '' NOT NULL,
	"set_by" text DEFAULT '' NOT NULL,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visit_cadence_overrides_mode" CHECK ("visit_cadence_overrides"."mode" in ('every', 'none')),
	CONSTRAINT "visit_cadence_overrides_weeks" CHECK (("visit_cadence_overrides"."mode" = 'every' and "visit_cadence_overrides"."weeks" in (1, 2, 3, 4, 6, 8, 12)) or ("visit_cadence_overrides"."mode" = 'none' and "visit_cadence_overrides"."weeks" is null))
);
--> statement-breakpoint
CREATE TABLE "visit_cadence_rules" (
	"location" text NOT NULL,
	"level" smallint NOT NULL,
	"weeks" smallint,
	"set_by" text DEFAULT '' NOT NULL,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visit_cadence_rules_location_level_pk" PRIMARY KEY("location","level"),
	CONSTRAINT "visit_cadence_rules_level" CHECK ("visit_cadence_rules"."level" between 1 and 4),
	CONSTRAINT "visit_cadence_rules_weeks" CHECK ("visit_cadence_rules"."weeks" is null or "visit_cadence_rules"."weeks" in (1, 2, 3, 4, 6, 8, 12))
);
--> statement-breakpoint
CREATE TABLE "visit_cadence_settings" (
	"location" text PRIMARY KEY NOT NULL,
	"tracking_since" date NOT NULL,
	"reminder_days" smallint[] DEFAULT '{}'::smallint[] NOT NULL,
	"summary_day" smallint,
	"updated_by" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visit_cadence_settings_summary_day" CHECK ("visit_cadence_settings"."summary_day" is null or "visit_cadence_settings"."summary_day" between 0 and 6)
);
--> statement-breakpoint
CREATE TABLE "visit_reminder_stamps" (
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"day" date NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visit_reminder_stamps_user_id_kind_day_pk" PRIMARY KEY("user_id","kind","day"),
	CONSTRAINT "visit_reminder_stamps_kind" CHECK ("visit_reminder_stamps"."kind" in ('rep', 'summary', 'manual'))
);
--> statement-breakpoint
ALTER TABLE "visit_cadence_overrides" ADD CONSTRAINT "visit_cadence_overrides_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "visit_cadence_log_location_idx" ON "visit_cadence_log" USING btree ("location","at");--> statement-breakpoint
CREATE INDEX "visit_cadence_log_customer_idx" ON "visit_cadence_log" USING btree ("customer_id","at");