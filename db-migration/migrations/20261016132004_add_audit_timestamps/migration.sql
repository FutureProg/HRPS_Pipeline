-- inserted_at may already exist in production (NOT NULL, no default), which is
-- what made inserts fail; IF NOT EXISTS + SET DEFAULT/NOT NULL make this safe
-- whether or not the column is already there.
ALTER TABLE "safe_streets_halton"."hrps_data" ADD COLUMN IF NOT EXISTS "inserted_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "safe_streets_halton"."hrps_data" ALTER COLUMN "inserted_at" SET DEFAULT now();--> statement-breakpoint
ALTER TABLE "safe_streets_halton"."hrps_data" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "safe_streets_halton"."hrps_data" ALTER COLUMN "updated_at" SET DEFAULT now();
