CREATE TABLE IF NOT EXISTS "company_memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"list" text NOT NULL,
	"external_id" text NOT NULL,
	"name" text NOT NULL,
	"url" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "legal_entities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text DEFAULT 'gleif' NOT NULL,
	"lei" text,
	"registration_id" text,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"other_names" text[] DEFAULT '{}'::text[] NOT NULL,
	"cin_class" text,
	"listed" boolean DEFAULT false NOT NULL,
	"nic_code" text,
	"industry" text,
	"it_code" boolean DEFAULT false NOT NULL,
	"tech_adjacent" text,
	"incorporation_year" integer,
	"state" text,
	"cities" text[] DEFAULT '{}'::text[] NOT NULL,
	"postal_code" text,
	"address" text,
	"parent_lei" text,
	"parent_name" text,
	"parent_country" text,
	"ultimate_parent_lei" text,
	"ultimate_parent_name" text,
	"ultimate_parent_country" text,
	"group_key" text,
	"company_id" uuid,
	"linked_by" text DEFAULT 'auto' NOT NULL,
	"source_updated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "tracked" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "segments" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "tech" text DEFAULT 'unknown' NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "tech_reasons" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "industry" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "hq_country" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "parent_name" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "founded_year" integer;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "employees" integer;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "size_band" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "funding_stage" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "investors" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "listed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "india_cities" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "india_states" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "lists" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "priority" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "group_key" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "name_locked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "facets_updated_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "company_memberships" ADD CONSTRAINT "company_memberships_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "legal_entities" ADD CONSTRAINT "legal_entities_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "company_memberships_entry_uniq" ON "company_memberships" USING btree ("list","external_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "company_memberships_company_idx" ON "company_memberships" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "legal_entities_lei_uniq" ON "legal_entities" USING btree ("lei");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "legal_entities_registration_idx" ON "legal_entities" USING btree ("registration_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "legal_entities_company_idx" ON "legal_entities" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "legal_entities_group_idx" ON "legal_entities" USING btree ("group_key");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "companies_group_key_uniq" ON "companies" USING btree ("group_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "companies_tech_idx" ON "companies" USING btree ("tech");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "companies_segments_idx" ON "companies" USING gin ("segments");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "companies_lists_idx" ON "companies" USING gin ("lists");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "companies_cities_idx" ON "companies" USING gin ("india_cities");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "companies_states_idx" ON "companies" USING gin ("india_states");