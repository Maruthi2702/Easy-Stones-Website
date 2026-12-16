CREATE TABLE "visit_comments" (
	"id" text PRIMARY KEY NOT NULL,
	"visit_id" text NOT NULL,
	"author_id" text,
	"author_name" text NOT NULL,
	"author_role" text DEFAULT '' NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	"removed_by_id" text,
	"removed_by_name" text DEFAULT '' NOT NULL,
	"legacy" text DEFAULT '' NOT NULL,
	CONSTRAINT "visit_comments_id_format" CHECK ("id" ~ '^[0-9a-f]{24}$'),
	CONSTRAINT "visit_comments_legacy" CHECK ("legacy" in ('', 'manager', 'headquarters'))
);
--> statement-breakpoint
ALTER TABLE "visit_comments" ADD CONSTRAINT "visit_comments_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_comments" ADD CONSTRAINT "visit_comments_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_comments" ADD CONSTRAINT "visit_comments_removed_by_id_users_id_fk" FOREIGN KEY ("removed_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "visit_comments_visit_idx" ON "visit_comments" USING btree ("visit_id","created_at");
--> statement-breakpoint
-- The old Manager comment / Headquarters comment boxes carry no author, so each non-empty one becomes the FIRST comment on its visit,
-- written by "Manager" / "Headquarters" (src/utils/visitComments.ts). The two columns on `visits` are left exactly as they were.
INSERT INTO "visit_comments" ("id", "visit_id", "author_name", "author_role", "body", "created_at", "legacy")
SELECT substr(replace(gen_random_uuid()::text, '-', ''), 1, 24), "id", 'Manager', 'Earlier comment · name not recorded',
       btrim("manager_comment", E' \t\r\n'), 'epoch'::timestamptz, 'manager'
FROM "visits" WHERE btrim("manager_comment", E' \t\r\n') <> '';
--> statement-breakpoint
INSERT INTO "visit_comments" ("id", "visit_id", "author_name", "author_role", "body", "created_at", "legacy")
SELECT substr(replace(gen_random_uuid()::text, '-', ''), 1, 24), "id", 'Headquarters', 'Earlier comment · name not recorded',
       btrim("headquarters_comment", E' \t\r\n'), 'epoch'::timestamptz + interval '1 second', 'headquarters'
FROM "visits" WHERE btrim("headquarters_comment", E' \t\r\n') <> '';
