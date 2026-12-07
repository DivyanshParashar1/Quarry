CREATE TYPE "public"."outreach_session_company_status" AS ENUM('pending', 'running', 'done', 'failed');--> statement-breakpoint
ALTER TYPE "public"."outreach_session_status" ADD VALUE 'ready';--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "outreach_session_companies" (
	"session_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"status" "outreach_session_company_status" DEFAULT 'pending' NOT NULL,
	"research" jsonb,
	"resume_variant_id" uuid,
	"error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outreach_session_companies_session_id_company_id_pk" PRIMARY KEY("session_id","company_id")
);
--> statement-breakpoint
ALTER TABLE "review_items" ADD COLUMN "outreach_session_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "outreach_session_companies" ADD CONSTRAINT "outreach_session_companies_session_id_outreach_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."outreach_sessions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "outreach_session_companies" ADD CONSTRAINT "outreach_session_companies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "outreach_session_companies" ADD CONSTRAINT "outreach_session_companies_resume_variant_id_resume_variants_id_fk" FOREIGN KEY ("resume_variant_id") REFERENCES "public"."resume_variants"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "review_items" ADD CONSTRAINT "review_items_outreach_session_id_outreach_sessions_id_fk" FOREIGN KEY ("outreach_session_id") REFERENCES "public"."outreach_sessions"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "review_items_outreach_session_idx" ON "review_items" USING btree ("outreach_session_id");