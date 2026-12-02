CREATE TABLE `content_components` (
	`id` text PRIMARY KEY NOT NULL,
	`uid` text NOT NULL,
	`category` text NOT NULL,
	`display_name` text NOT NULL,
	`description` text,
	`icon` text,
	`fields` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `content_components_uid_uq` ON `content_components` (`uid`);--> statement-breakpoint
CREATE TABLE `content_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`type_id` text NOT NULL,
	`locale` text NOT NULL,
	`status` text NOT NULL,
	`data` text NOT NULL,
	`published_at` integer,
	`created_by` text,
	`updated_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`type_id`) REFERENCES `content_types`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `content_entries_document_locale_status_uq` ON `content_entries` (`document_id`,`locale`,`status`);--> statement-breakpoint
CREATE INDEX `content_entries_listing_idx` ON `content_entries` (`type_id`,`status`,`locale`,`created_at`);--> statement-breakpoint
CREATE TABLE `content_references` (
	`entry_id` text NOT NULL,
	`type_id` text NOT NULL,
	`field` text NOT NULL,
	`path` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`target_id` text NOT NULL,
	PRIMARY KEY(`entry_id`, `path`, `position`),
	FOREIGN KEY (`entry_id`) REFERENCES `content_entries`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `content_references_target_idx` ON `content_references` (`kind`,`target_id`);--> statement-breakpoint
CREATE INDEX `content_references_field_idx` ON `content_references` (`type_id`,`field`,`target_id`);--> statement-breakpoint
CREATE TABLE `content_schema_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `content_types` (
	`id` text PRIMARY KEY NOT NULL,
	`api_id` text NOT NULL,
	`plural_api_id` text NOT NULL,
	`kind` text NOT NULL,
	`display_name` text NOT NULL,
	`description` text,
	`fields` text NOT NULL,
	`options` text NOT NULL,
	`owner` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `content_types_api_id_uq` ON `content_types` (`api_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `content_types_plural_api_id_uq` ON `content_types` (`plural_api_id`);--> statement-breakpoint
CREATE TABLE `content_entry_values` (
	`entry_id` text NOT NULL,
	`type_id` text NOT NULL,
	`field` text NOT NULL,
	`value_text` text,
	`value_number` real,
	`value_date` integer,
	`value_bool` integer,
	PRIMARY KEY(`entry_id`, `field`),
	FOREIGN KEY (`entry_id`) REFERENCES `content_entries`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `content_values_text_idx` ON `content_entry_values` (`type_id`,`field`,`value_text`);--> statement-breakpoint
CREATE INDEX `content_values_number_idx` ON `content_entry_values` (`type_id`,`field`,`value_number`);--> statement-breakpoint
CREATE INDEX `content_values_date_idx` ON `content_entry_values` (`type_id`,`field`,`value_date`);