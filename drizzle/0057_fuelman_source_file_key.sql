ALTER TABLE "acct_fuelman_sources" ALTER COLUMN "pdf" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "acct_fuelman_sources" ADD COLUMN "file_key" text;