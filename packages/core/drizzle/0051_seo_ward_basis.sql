-- How a venue page's ward was found (ADR 0047). Wards placed before this migration all came
-- from the address (ADR 0046).
ALTER TABLE "venue_pages" ADD COLUMN "ward_basis" text;--> statement-breakpoint
UPDATE "venue_pages" SET "ward_basis" = 'address' WHERE "ward_slug" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "venue_pages" ADD CONSTRAINT "venue_pages_ward_basis_ck" CHECK (("venue_pages"."ward_slug" is null) = ("venue_pages"."ward_basis" is null) and coalesce("venue_pages"."ward_basis" in ('address', 'boundary', 'mapping'), true));
