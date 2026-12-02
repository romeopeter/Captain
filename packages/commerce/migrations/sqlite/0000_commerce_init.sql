CREATE TABLE `commerce_carts` (
	`id` text PRIMARY KEY NOT NULL,
	`currency` text NOT NULL,
	`status` text NOT NULL,
	`email` text,
	`customer_id` text,
	`shipping_address` text,
	`billing_address` text,
	`shipping_option_id` text,
	`discount_id` text,
	`completed_at` integer,
	`metadata` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `commerce_customers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`shipping_option_id`) REFERENCES `commerce_shipping_options`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`discount_id`) REFERENCES `commerce_discounts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `commerce_carts_status_idx` ON `commerce_carts` (`status`,`updated_at`);--> statement-breakpoint
CREATE TABLE `commerce_counters` (
	`name` text PRIMARY KEY NOT NULL,
	`value` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `commerce_customers` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`first_name` text,
	`last_name` text,
	`phone` text,
	`metadata` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `commerce_customers_email_uq` ON `commerce_customers` (`email`);--> statement-breakpoint
CREATE TABLE `commerce_discounts` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`type` text NOT NULL,
	`value` integer NOT NULL,
	`currency` text,
	`min_subtotal` integer,
	`usage_limit` integer,
	`usage_count` integer DEFAULT 0 NOT NULL,
	`starts_at` integer,
	`ends_at` integer,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `commerce_discounts_code_uq` ON `commerce_discounts` (`code`);--> statement-breakpoint
CREATE TABLE `commerce_fulfillments` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`provider` text NOT NULL,
	`status` text NOT NULL,
	`tracking_number` text,
	`tracking_url` text,
	`data` text NOT NULL,
	`shipped_at` integer,
	`delivered_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `commerce_orders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `commerce_fulfillments_order_idx` ON `commerce_fulfillments` (`order_id`);--> statement-breakpoint
CREATE TABLE `commerce_inventory_items` (
	`id` text PRIMARY KEY NOT NULL,
	`variant_id` text NOT NULL,
	`stocked_quantity` integer DEFAULT 0 NOT NULL,
	`reserved_quantity` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`variant_id`) REFERENCES `commerce_product_variants`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `commerce_inventory_variant_uq` ON `commerce_inventory_items` (`variant_id`);--> statement-breakpoint
CREATE TABLE `commerce_cart_line_items` (
	`id` text PRIMARY KEY NOT NULL,
	`cart_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`quantity` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`cart_id`) REFERENCES `commerce_carts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`variant_id`) REFERENCES `commerce_product_variants`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `commerce_line_items_cart_variant_uq` ON `commerce_cart_line_items` (`cart_id`,`variant_id`);--> statement-breakpoint
CREATE TABLE `commerce_order_line_items` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`variant_id` text,
	`product_id` text,
	`title` text NOT NULL,
	`variant_title` text NOT NULL,
	`sku` text NOT NULL,
	`quantity` integer NOT NULL,
	`unit_price` integer NOT NULL,
	`total` integer NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `commerce_orders`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`variant_id`) REFERENCES `commerce_product_variants`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `commerce_order_lines_order_idx` ON `commerce_order_line_items` (`order_id`);--> statement-breakpoint
CREATE INDEX `commerce_order_lines_variant_idx` ON `commerce_order_line_items` (`variant_id`);--> statement-breakpoint
CREATE TABLE `commerce_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`display_id` integer NOT NULL,
	`cart_id` text NOT NULL,
	`customer_id` text,
	`email` text NOT NULL,
	`currency` text NOT NULL,
	`status` text NOT NULL,
	`payment_status` text NOT NULL,
	`fulfillment_status` text NOT NULL,
	`subtotal` integer NOT NULL,
	`discount_total` integer NOT NULL,
	`shipping_total` integer NOT NULL,
	`tax_total` integer NOT NULL,
	`total` integer NOT NULL,
	`shipping_address` text,
	`billing_address` text,
	`shipping_method` text,
	`discount` text,
	`access_token_hash` text NOT NULL,
	`placed_at` integer,
	`canceled_at` integer,
	`completed_at` integer,
	`expires_at` integer,
	`cancel_reason` text,
	`metadata` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `commerce_customers`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `commerce_orders_display_id_uq` ON `commerce_orders` (`display_id`);--> statement-breakpoint
CREATE INDEX `commerce_orders_cart_idx` ON `commerce_orders` (`cart_id`);--> statement-breakpoint
CREATE INDEX `commerce_orders_status_idx` ON `commerce_orders` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `commerce_orders_expiry_idx` ON `commerce_orders` (`status`,`expires_at`);--> statement-breakpoint
CREATE INDEX `commerce_orders_customer_idx` ON `commerce_orders` (`customer_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `commerce_payments` (
	`id` text PRIMARY KEY NOT NULL,
	`order_id` text NOT NULL,
	`provider` text NOT NULL,
	`amount` integer NOT NULL,
	`currency` text NOT NULL,
	`status` text NOT NULL,
	`reference` text NOT NULL,
	`redirect_url` text,
	`error` text,
	`data` text NOT NULL,
	`captured_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `commerce_orders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `commerce_payments_provider_reference_uq` ON `commerce_payments` (`provider`,`reference`);--> statement-breakpoint
CREATE INDEX `commerce_payments_order_idx` ON `commerce_payments` (`order_id`);--> statement-breakpoint
CREATE TABLE `commerce_price_sets` (
	`id` text PRIMARY KEY NOT NULL,
	`variant_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`variant_id`) REFERENCES `commerce_product_variants`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `commerce_price_sets_variant_uq` ON `commerce_price_sets` (`variant_id`);--> statement-breakpoint
CREATE TABLE `commerce_prices` (
	`id` text PRIMARY KEY NOT NULL,
	`price_set_id` text NOT NULL,
	`currency` text NOT NULL,
	`amount` integer NOT NULL,
	`compare_at_amount` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`price_set_id`) REFERENCES `commerce_price_sets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `commerce_prices_set_currency_uq` ON `commerce_prices` (`price_set_id`,`currency`);--> statement-breakpoint
CREATE TABLE `commerce_products` (
	`id` text PRIMARY KEY NOT NULL,
	`handle` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`status` text NOT NULL,
	`options` text NOT NULL,
	`thumbnail_id` text,
	`image_ids` text NOT NULL,
	`metadata` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `commerce_products_handle_uq` ON `commerce_products` (`handle`);--> statement-breakpoint
CREATE INDEX `commerce_products_status_idx` ON `commerce_products` (`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `commerce_reservations` (
	`id` text PRIMARY KEY NOT NULL,
	`inventory_item_id` text NOT NULL,
	`order_id` text NOT NULL,
	`quantity` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`inventory_item_id`) REFERENCES `commerce_inventory_items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`order_id`) REFERENCES `commerce_orders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `commerce_reservations_order_idx` ON `commerce_reservations` (`order_id`);--> statement-breakpoint
CREATE INDEX `commerce_reservations_expiry_idx` ON `commerce_reservations` (`expires_at`);--> statement-breakpoint
CREATE TABLE `commerce_shipping_options` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`provider` text NOT NULL,
	`prices` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`metadata` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `commerce_product_variants` (
	`id` text PRIMARY KEY NOT NULL,
	`product_id` text NOT NULL,
	`sku` text NOT NULL,
	`title` text NOT NULL,
	`options` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`manage_inventory` integer DEFAULT true NOT NULL,
	`allow_backorder` integer DEFAULT false NOT NULL,
	`metadata` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `commerce_products`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `commerce_variants_sku_uq` ON `commerce_product_variants` (`sku`);--> statement-breakpoint
CREATE INDEX `commerce_variants_product_idx` ON `commerce_product_variants` (`product_id`,`position`);