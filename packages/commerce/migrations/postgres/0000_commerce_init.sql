CREATE TABLE "commerce_carts" (
	"id" text PRIMARY KEY NOT NULL,
	"currency" text NOT NULL,
	"status" text NOT NULL,
	"email" text,
	"customer_id" text,
	"shipping_address" jsonb,
	"billing_address" jsonb,
	"shipping_option_id" text,
	"discount_id" text,
	"completed_at" timestamp (3) with time zone,
	"metadata" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_counters" (
	"name" text PRIMARY KEY NOT NULL,
	"value" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_customers" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"first_name" text,
	"last_name" text,
	"phone" text,
	"metadata" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_discounts" (
	"id" text PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"type" text NOT NULL,
	"value" bigint NOT NULL,
	"currency" text,
	"min_subtotal" bigint,
	"usage_limit" integer,
	"usage_count" integer DEFAULT 0 NOT NULL,
	"starts_at" timestamp (3) with time zone,
	"ends_at" timestamp (3) with time zone,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_fulfillments" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"provider" text NOT NULL,
	"status" text NOT NULL,
	"tracking_number" text,
	"tracking_url" text,
	"data" jsonb NOT NULL,
	"shipped_at" timestamp (3) with time zone,
	"delivered_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_inventory_items" (
	"id" text PRIMARY KEY NOT NULL,
	"variant_id" text NOT NULL,
	"stocked_quantity" integer DEFAULT 0 NOT NULL,
	"reserved_quantity" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_cart_line_items" (
	"id" text PRIMARY KEY NOT NULL,
	"cart_id" text NOT NULL,
	"variant_id" text NOT NULL,
	"quantity" integer NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_order_line_items" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"variant_id" text,
	"product_id" text,
	"title" text NOT NULL,
	"variant_title" text NOT NULL,
	"sku" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price" bigint NOT NULL,
	"total" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_orders" (
	"id" text PRIMARY KEY NOT NULL,
	"display_id" integer NOT NULL,
	"cart_id" text NOT NULL,
	"customer_id" text,
	"email" text NOT NULL,
	"currency" text NOT NULL,
	"status" text NOT NULL,
	"payment_status" text NOT NULL,
	"fulfillment_status" text NOT NULL,
	"subtotal" bigint NOT NULL,
	"discount_total" bigint NOT NULL,
	"shipping_total" bigint NOT NULL,
	"tax_total" bigint NOT NULL,
	"total" bigint NOT NULL,
	"shipping_address" jsonb,
	"billing_address" jsonb,
	"shipping_method" jsonb,
	"discount" jsonb,
	"access_token_hash" text NOT NULL,
	"placed_at" timestamp (3) with time zone,
	"canceled_at" timestamp (3) with time zone,
	"completed_at" timestamp (3) with time zone,
	"expires_at" timestamp (3) with time zone,
	"cancel_reason" text,
	"metadata" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_payments" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"provider" text NOT NULL,
	"amount" bigint NOT NULL,
	"currency" text NOT NULL,
	"status" text NOT NULL,
	"reference" text NOT NULL,
	"redirect_url" text,
	"error" text,
	"data" jsonb NOT NULL,
	"captured_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_price_sets" (
	"id" text PRIMARY KEY NOT NULL,
	"variant_id" text NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_prices" (
	"id" text PRIMARY KEY NOT NULL,
	"price_set_id" text NOT NULL,
	"currency" text NOT NULL,
	"amount" bigint NOT NULL,
	"compare_at_amount" bigint,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_products" (
	"id" text PRIMARY KEY NOT NULL,
	"handle" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"status" text NOT NULL,
	"options" jsonb NOT NULL,
	"thumbnail_id" text,
	"image_ids" jsonb NOT NULL,
	"metadata" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_reservations" (
	"id" text PRIMARY KEY NOT NULL,
	"inventory_item_id" text NOT NULL,
	"order_id" text NOT NULL,
	"quantity" integer NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_shipping_options" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"provider" text NOT NULL,
	"prices" jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"metadata" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commerce_product_variants" (
	"id" text PRIMARY KEY NOT NULL,
	"product_id" text NOT NULL,
	"sku" text NOT NULL,
	"title" text NOT NULL,
	"options" jsonb NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"manage_inventory" boolean DEFAULT true NOT NULL,
	"allow_backorder" boolean DEFAULT false NOT NULL,
	"metadata" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "commerce_carts" ADD CONSTRAINT "commerce_carts_customer_id_commerce_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."commerce_customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_carts" ADD CONSTRAINT "commerce_carts_shipping_option_id_commerce_shipping_options_id_fk" FOREIGN KEY ("shipping_option_id") REFERENCES "public"."commerce_shipping_options"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_carts" ADD CONSTRAINT "commerce_carts_discount_id_commerce_discounts_id_fk" FOREIGN KEY ("discount_id") REFERENCES "public"."commerce_discounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_fulfillments" ADD CONSTRAINT "commerce_fulfillments_order_id_commerce_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."commerce_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_inventory_items" ADD CONSTRAINT "commerce_inventory_items_variant_id_commerce_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."commerce_product_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_cart_line_items" ADD CONSTRAINT "commerce_cart_line_items_cart_id_commerce_carts_id_fk" FOREIGN KEY ("cart_id") REFERENCES "public"."commerce_carts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_cart_line_items" ADD CONSTRAINT "commerce_cart_line_items_variant_id_commerce_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."commerce_product_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_order_line_items" ADD CONSTRAINT "commerce_order_line_items_order_id_commerce_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."commerce_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_order_line_items" ADD CONSTRAINT "commerce_order_line_items_variant_id_commerce_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."commerce_product_variants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_orders" ADD CONSTRAINT "commerce_orders_customer_id_commerce_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."commerce_customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_payments" ADD CONSTRAINT "commerce_payments_order_id_commerce_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."commerce_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_price_sets" ADD CONSTRAINT "commerce_price_sets_variant_id_commerce_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."commerce_product_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_prices" ADD CONSTRAINT "commerce_prices_price_set_id_commerce_price_sets_id_fk" FOREIGN KEY ("price_set_id") REFERENCES "public"."commerce_price_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_reservations" ADD CONSTRAINT "commerce_reservations_inventory_item_id_commerce_inventory_items_id_fk" FOREIGN KEY ("inventory_item_id") REFERENCES "public"."commerce_inventory_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_reservations" ADD CONSTRAINT "commerce_reservations_order_id_commerce_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."commerce_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commerce_product_variants" ADD CONSTRAINT "commerce_product_variants_product_id_commerce_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."commerce_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commerce_carts_status_idx" ON "commerce_carts" USING btree ("status","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_customers_email_uq" ON "commerce_customers" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_discounts_code_uq" ON "commerce_discounts" USING btree ("code");--> statement-breakpoint
CREATE INDEX "commerce_fulfillments_order_idx" ON "commerce_fulfillments" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_inventory_variant_uq" ON "commerce_inventory_items" USING btree ("variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_line_items_cart_variant_uq" ON "commerce_cart_line_items" USING btree ("cart_id","variant_id");--> statement-breakpoint
CREATE INDEX "commerce_order_lines_order_idx" ON "commerce_order_line_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "commerce_order_lines_variant_idx" ON "commerce_order_line_items" USING btree ("variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_orders_display_id_uq" ON "commerce_orders" USING btree ("display_id");--> statement-breakpoint
CREATE INDEX "commerce_orders_cart_idx" ON "commerce_orders" USING btree ("cart_id");--> statement-breakpoint
CREATE INDEX "commerce_orders_status_idx" ON "commerce_orders" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "commerce_orders_expiry_idx" ON "commerce_orders" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "commerce_orders_customer_idx" ON "commerce_orders" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_payments_provider_reference_uq" ON "commerce_payments" USING btree ("provider","reference");--> statement-breakpoint
CREATE INDEX "commerce_payments_order_idx" ON "commerce_payments" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_price_sets_variant_uq" ON "commerce_price_sets" USING btree ("variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_prices_set_currency_uq" ON "commerce_prices" USING btree ("price_set_id","currency");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_products_handle_uq" ON "commerce_products" USING btree ("handle");--> statement-breakpoint
CREATE INDEX "commerce_products_status_idx" ON "commerce_products" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "commerce_reservations_order_idx" ON "commerce_reservations" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "commerce_reservations_expiry_idx" ON "commerce_reservations" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_variants_sku_uq" ON "commerce_product_variants" USING btree ("sku");--> statement-breakpoint
CREATE INDEX "commerce_variants_product_idx" ON "commerce_product_variants" USING btree ("product_id","position");