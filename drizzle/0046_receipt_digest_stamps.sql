CREATE TABLE "receipt_digest_stamps" (
	"user_id" text NOT NULL,
	"day" date NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipt_digest_stamps_user_id_day_pk" PRIMARY KEY("user_id","day")
);
