CREATE TABLE `cpt_entity_links` (
	`id` text PRIMARY KEY NOT NULL,
	`relation` text NOT NULL,
	`source_module` text NOT NULL,
	`source_type` text NOT NULL,
	`source_id` text NOT NULL,
	`target_module` text NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`metadata` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cpt_entity_links_uq` ON `cpt_entity_links` (`relation`,`source_id`,`target_id`);--> statement-breakpoint
CREATE INDEX `cpt_entity_links_source_idx` ON `cpt_entity_links` (`source_type`,`source_id`);--> statement-breakpoint
CREATE INDEX `cpt_entity_links_target_idx` ON `cpt_entity_links` (`target_type`,`target_id`);--> statement-breakpoint
CREATE TABLE `cpt_media` (
	`id` text PRIMARY KEY NOT NULL,
	`driver` text NOT NULL,
	`key` text NOT NULL,
	`url` text NOT NULL,
	`filename` text NOT NULL,
	`mime_type` text NOT NULL,
	`size` integer NOT NULL,
	`width` integer,
	`height` integer,
	`alt` text,
	`caption` text,
	`variants` text NOT NULL,
	`metadata` text NOT NULL,
	`uploaded_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`uploaded_by`) REFERENCES `cpt_users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cpt_media_driver_key_uq` ON `cpt_media` (`driver`,`key`);--> statement-breakpoint
CREATE INDEX `cpt_media_created_idx` ON `cpt_media` (`created_at`);--> statement-breakpoint
CREATE INDEX `cpt_media_mime_idx` ON `cpt_media` (`mime_type`);--> statement-breakpoint
CREATE TABLE `cpt_roles` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`permissions` text NOT NULL,
	`is_system` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cpt_roles_name_uq` ON `cpt_roles` (`name`);--> statement-breakpoint
CREATE TABLE `cpt_users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`password_hash` text NOT NULL,
	`display_name` text,
	`role_id` text NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`last_login_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`role_id`) REFERENCES `cpt_roles`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cpt_users_email_uq` ON `cpt_users` (`email`);--> statement-breakpoint
CREATE INDEX `cpt_users_role_idx` ON `cpt_users` (`role_id`);--> statement-breakpoint
CREATE TABLE `cpt_webhooks` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`url` text NOT NULL,
	`events` text NOT NULL,
	`secret` text NOT NULL,
	`headers` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`last_status` integer,
	`last_error` text,
	`last_delivered_at` integer,
	`failure_count` integer DEFAULT 0 NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `cpt_users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `cpt_webhooks_enabled_idx` ON `cpt_webhooks` (`enabled`);