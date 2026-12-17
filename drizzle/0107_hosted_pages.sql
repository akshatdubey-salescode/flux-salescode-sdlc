-- Idempotent (see CLAUDE.md): safe to re-run if some objects already exist.
CREATE TABLE IF NOT EXISTS "hosted_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"html" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"owner_email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"taken_down_at" timestamp with time zone,
	"taken_down_by" text
);
--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "hosted_pages" ADD CONSTRAINT "hosted_pages_owner_email_users_id_fk" FOREIGN KEY ("owner_email") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "hosted_pages" ADD CONSTRAINT "hosted_pages_taken_down_by_users_id_fk" FOREIGN KEY ("taken_down_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "hosted_pages_slug_idx" ON "hosted_pages" USING btree ("slug");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hosted_pages_owner_idx" ON "hosted_pages" USING btree ("owner_email");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hosted_pages_updated_at_idx" ON "hosted_pages" USING btree ("updated_at");