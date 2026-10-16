-- Existing rows are backfilled with the migration time (the "epoch of tracking"),
-- then the default is dropped so every future writer must supply the Run start.
ALTER TABLE "safe_streets_halton"."hrps_data" ADD COLUMN "inserted_at" timestamp with time zone NOT NULL DEFAULT now();--> statement-breakpoint
ALTER TABLE "safe_streets_halton"."hrps_data" ADD COLUMN "updated_at" timestamp with time zone NOT NULL DEFAULT now();--> statement-breakpoint
ALTER TABLE "safe_streets_halton"."hrps_data" ALTER COLUMN "inserted_at" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "safe_streets_halton"."hrps_data" ALTER COLUMN "updated_at" DROP DEFAULT;
