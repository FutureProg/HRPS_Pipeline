CREATE SCHEMA "safe_streets_halton";
--> statement-breakpoint
CREATE TABLE "safe_streets_halton"."hrps_data" (
	"case_no" text,
	"date" timestamp with time zone NOT NULL,
	"description" text NOT NULL,
	"location" text,
	"city" text,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"globalId" varchar(255) NOT NULL UNIQUE
);
