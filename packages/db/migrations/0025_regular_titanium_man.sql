CREATE TYPE "public"."outreach_session_status" AS ENUM('draft', 'drafting', 'review', 'done');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "outreach_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"import_id" uuid NOT NULL,
	"sending_account" text NOT NULL,
	"company_ids" uuid[] NOT NULL,
	"status" "outreach_session_status" DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
