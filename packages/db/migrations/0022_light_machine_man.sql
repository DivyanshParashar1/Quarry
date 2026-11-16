CREATE TABLE IF NOT EXISTS "dismissed_jobs" (
	"fingerprint" text PRIMARY KEY NOT NULL,
	"company" text NOT NULL,
	"title" text NOT NULL,
	"locations" text[] DEFAULT '{}'::text[] NOT NULL,
	"dismissed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "location_scope" text DEFAULT 'india' NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "scope_decided_by" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "jobs_location_scope_idx" ON "jobs" USING btree ("location_scope");