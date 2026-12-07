-- Idempotent: these tables may already exist on some databases.
CREATE TABLE IF NOT EXISTS "delivery_release_note_deletions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"delivery_id" uuid NOT NULL,
	"movement_id" uuid NOT NULL,
	"label" text NOT NULL,
	"deleted_by" text,
	"deleted_by_name" text,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revisions" integer NOT NULL,
	"files" integer NOT NULL,
	"failed_keys" text[] DEFAULT '{}'::text[] NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "delivery_release_note_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"release_note_id" uuid NOT NULL,
	"rev" integer NOT NULL,
	"kind" text NOT NULL,
	"content" jsonb NOT NULL,
	"file_key" text NOT NULL,
	"file_name" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"created_by" text,
	"created_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "delivery_release_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"delivery_id" uuid NOT NULL,
	"movement_id" uuid NOT NULL,
	"label" text NOT NULL,
	"release_date" date NOT NULL,
	"jira_keys" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_by" text,
	"created_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"current_revision" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "delivery_release_note_revisions" ADD CONSTRAINT "delivery_release_note_revisions_release_note_id_delivery_release_notes_id_fk" FOREIGN KEY ("release_note_id") REFERENCES "public"."delivery_release_notes"("id") ON DELETE cascade ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "delivery_release_note_revisions" ADD CONSTRAINT "delivery_release_note_revisions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "delivery_release_notes" ADD CONSTRAINT "delivery_release_notes_delivery_id_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."deliveries"("id") ON DELETE cascade ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "delivery_release_notes" ADD CONSTRAINT "delivery_release_notes_movement_id_delivery_movements_id_fk" FOREIGN KEY ("movement_id") REFERENCES "public"."delivery_movements"("id") ON DELETE cascade ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
DO $$ BEGIN ALTER TABLE "delivery_release_notes" ADD CONSTRAINT "delivery_release_notes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action; EXCEPTION WHEN duplicate_object THEN NULL; END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "delivery_release_note_revisions_note_rev_idx" ON "delivery_release_note_revisions" USING btree ("release_note_id","rev");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "delivery_release_notes_movement_idx" ON "delivery_release_notes" USING btree ("movement_id","created_at");