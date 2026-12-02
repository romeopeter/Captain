CREATE TABLE "cpt_entity_links" (
	"id" text PRIMARY KEY NOT NULL,
	"relation" text NOT NULL,
	"source_module" text NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"target_module" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"metadata" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cpt_media" (
	"id" text PRIMARY KEY NOT NULL,
	"driver" text NOT NULL,
	"key" text NOT NULL,
	"url" text NOT NULL,
	"filename" text NOT NULL,
	"mime_type" text NOT NULL,
	"size" bigint NOT NULL,
	"width" integer,
	"height" integer,
	"alt" text,
	"caption" text,
	"variants" jsonb NOT NULL,
	"metadata" jsonb NOT NULL,
	"uploaded_by" text,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cpt_roles" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"permissions" jsonb NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cpt_users" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"display_name" text,
	"role_id" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cpt_webhooks" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"events" jsonb NOT NULL,
	"secret" text NOT NULL,
	"headers" jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"last_status" integer,
	"last_error" text,
	"last_delivered_at" timestamp (3) with time zone,
	"failure_count" integer DEFAULT 0 NOT NULL,
	"created_by" text,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cpt_media" ADD CONSTRAINT "cpt_media_uploaded_by_cpt_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."cpt_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cpt_users" ADD CONSTRAINT "cpt_users_role_id_cpt_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."cpt_roles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cpt_webhooks" ADD CONSTRAINT "cpt_webhooks_created_by_cpt_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."cpt_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cpt_entity_links_uq" ON "cpt_entity_links" USING btree ("relation","source_id","target_id");--> statement-breakpoint
CREATE INDEX "cpt_entity_links_source_idx" ON "cpt_entity_links" USING btree ("source_type","source_id");--> statement-breakpoint
CREATE INDEX "cpt_entity_links_target_idx" ON "cpt_entity_links" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cpt_media_driver_key_uq" ON "cpt_media" USING btree ("driver","key");--> statement-breakpoint
CREATE INDEX "cpt_media_created_idx" ON "cpt_media" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "cpt_media_mime_idx" ON "cpt_media" USING btree ("mime_type");--> statement-breakpoint
CREATE UNIQUE INDEX "cpt_roles_name_uq" ON "cpt_roles" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "cpt_users_email_uq" ON "cpt_users" USING btree ("email");--> statement-breakpoint
CREATE INDEX "cpt_users_role_idx" ON "cpt_users" USING btree ("role_id");--> statement-breakpoint
CREATE INDEX "cpt_webhooks_enabled_idx" ON "cpt_webhooks" USING btree ("enabled");