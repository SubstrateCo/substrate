CREATE TABLE "auth_freemail_list" (
	"id" text PRIMARY KEY NOT NULL,
	"domains" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fetched_at" timestamp with time zone
);
