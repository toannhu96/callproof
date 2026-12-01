ALTER TABLE "authors" ADD COLUMN "handle" text;--> statement-breakpoint
ALTER TABLE "authors" ADD COLUMN "influence_score" double precision;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "source" text DEFAULT 'api' NOT NULL;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "time_error_ms" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "age_text" text;--> statement-breakpoint
ALTER TABLE "authors" ADD CONSTRAINT "authors_handle_unique" UNIQUE("handle");