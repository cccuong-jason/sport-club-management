CREATE TABLE "source_site_links" (
	"site_a" text NOT NULL,
	"site_b" text NOT NULL,
	"reason" text NOT NULL,
	"phone_hash" text,
	"refreshed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "source_site_links_pk" PRIMARY KEY("site_a","site_b"),
	CONSTRAINT "source_site_links_reason_ck" CHECK ("source_site_links"."reason" in ('site_phone'))
);
--> statement-breakpoint
ALTER TABLE "observations" ADD COLUMN "origin" text;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "publishable" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "crawl_sources" ADD COLUMN "trust" text DEFAULT 'trusted' NOT NULL;--> statement-breakpoint
ALTER TABLE "crawl_sources" ADD CONSTRAINT "crawl_sources_trust_chk" CHECK ("crawl_sources"."trust" in ('trusted', 'probation'));