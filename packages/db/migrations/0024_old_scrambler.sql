ALTER TYPE "public"."sent_email_status" ADD VALUE IF NOT EXISTS 'bounced';--> statement-breakpoint
ALTER TYPE "public"."sent_email_status" ADD VALUE IF NOT EXISTS 'standby';--> statement-breakpoint
ALTER TABLE "sent_emails" ADD COLUMN "bounced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sent_emails" ADD COLUMN "bounce_reason" text;--> statement-breakpoint
ALTER TABLE "sent_emails" ADD COLUMN "replaced_by" uuid;--> statement-breakpoint
ALTER TABLE "sent_emails" ADD COLUMN "replaces" uuid;--> statement-breakpoint
ALTER TABLE "sent_emails" ADD COLUMN "standby_for_domain" text;--> statement-breakpoint
ALTER TABLE "sent_emails" ADD COLUMN "standby_rank" integer;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sent_emails_bounced_at_idx" ON "sent_emails" USING btree ("bounced_at");