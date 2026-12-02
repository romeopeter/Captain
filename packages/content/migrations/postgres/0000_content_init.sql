CREATE TABLE "content_components" (
	"id" text PRIMARY KEY NOT NULL,
	"uid" text NOT NULL,
	"category" text NOT NULL,
	"display_name" text NOT NULL,
	"description" text,
	"icon" text,
	"fields" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"document_id" text NOT NULL,
	"type_id" text NOT NULL,
	"locale" text NOT NULL,
	"status" text NOT NULL,
	"data" jsonb NOT NULL,
	"published_at" timestamp (3) with time zone,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content_references" (
	"entry_id" text NOT NULL,
	"type_id" text NOT NULL,
	"field" text NOT NULL,
	"path" text NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"target_id" text NOT NULL,
	CONSTRAINT "content_references_entry_id_path_position_pk" PRIMARY KEY("entry_id","path","position")
);
--> statement-breakpoint
CREATE TABLE "content_schema_state" (
	"id" integer PRIMARY KEY NOT NULL,
	"revision" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content_types" (
	"id" text PRIMARY KEY NOT NULL,
	"api_id" text NOT NULL,
	"plural_api_id" text NOT NULL,
	"kind" text NOT NULL,
	"display_name" text NOT NULL,
	"description" text,
	"fields" jsonb NOT NULL,
	"options" jsonb NOT NULL,
	"owner" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content_entry_values" (
	"entry_id" text NOT NULL,
	"type_id" text NOT NULL,
	"field" text NOT NULL,
	"value_text" text,
	"value_number" double precision,
	"value_date" timestamp (3) with time zone,
	"value_bool" boolean,
	CONSTRAINT "content_entry_values_entry_id_field_pk" PRIMARY KEY("entry_id","field")
);
--> statement-breakpoint
ALTER TABLE "content_entries" ADD CONSTRAINT "content_entries_type_id_content_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."content_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_references" ADD CONSTRAINT "content_references_entry_id_content_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."content_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_entry_values" ADD CONSTRAINT "content_entry_values_entry_id_content_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."content_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "content_components_uid_uq" ON "content_components" USING btree ("uid");--> statement-breakpoint
CREATE UNIQUE INDEX "content_entries_document_locale_status_uq" ON "content_entries" USING btree ("document_id","locale","status");--> statement-breakpoint
CREATE INDEX "content_entries_listing_idx" ON "content_entries" USING btree ("type_id","status","locale","created_at");--> statement-breakpoint
CREATE INDEX "content_references_target_idx" ON "content_references" USING btree ("kind","target_id");--> statement-breakpoint
CREATE INDEX "content_references_field_idx" ON "content_references" USING btree ("type_id","field","target_id");--> statement-breakpoint
CREATE UNIQUE INDEX "content_types_api_id_uq" ON "content_types" USING btree ("api_id");--> statement-breakpoint
CREATE UNIQUE INDEX "content_types_plural_api_id_uq" ON "content_types" USING btree ("plural_api_id");--> statement-breakpoint
CREATE INDEX "content_values_text_idx" ON "content_entry_values" USING btree ("type_id","field","value_text");--> statement-breakpoint
CREATE INDEX "content_values_number_idx" ON "content_entry_values" USING btree ("type_id","field","value_number");--> statement-breakpoint
CREATE INDEX "content_values_date_idx" ON "content_entry_values" USING btree ("type_id","field","value_date");