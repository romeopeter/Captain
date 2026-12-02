/**
 * Contract tests: the SDK's hand-written wire types must be *identical* to the server's DTOs.
 * These are compile-time assertions (checked by `npm run typecheck`); a drift on either side
 * fails the build instead of surfacing as `undefined` in someone's storefront.
 */
import type {
  CartDto,
  CartItemDto,
  FulfillmentDto,
  OrderDto,
  OrderItemDto,
  PaymentDto,
  PriceDto,
  StoreProductDto,
  StoreShippingOptionDto,
  StoreVariantDto,
  TotalsDto,
} from '@cpt/commerce';
import type { EntryDto } from '@cpt/content';
import type { PublicMedia, PublicUser, Page as ServerPage } from '@cpt/core';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type {
  AccessToken,
  Address,
  Cart,
  CartItem,
  CheckoutResult,
  EntrySystemFields,
  Fulfillment,
  Media,
  MediaRef,
  Order,
  OrderItem,
  Page,
  Payment,
  PaymentStatus,
  Price,
  ShippingQuote,
  StoreProduct,
  StoreVariant,
  Totals,
} from '../src/index.js';

describe('SDK wire types match the server DTOs', () => {
  it('storefront', () => {
    expectTypeOf<StoreProduct>().toEqualTypeOf<StoreProductDto>();
    expectTypeOf<StoreVariant>().toEqualTypeOf<StoreVariantDto>();
    expectTypeOf<Price>().toEqualTypeOf<PriceDto>();
    expectTypeOf<MediaRef>().toEqualTypeOf<NonNullable<StoreProductDto['thumbnail']>>();
    expectTypeOf<Cart>().toEqualTypeOf<CartDto>();
    expectTypeOf<CartItem>().toEqualTypeOf<CartItemDto>();
    expectTypeOf<Totals>().toEqualTypeOf<TotalsDto>();
    expectTypeOf<Address>().toEqualTypeOf<NonNullable<CartDto['shippingAddress']>>();
    expectTypeOf<ShippingQuote>().toEqualTypeOf<StoreShippingOptionDto>();
    expectTypeOf<Order>().toEqualTypeOf<OrderDto>();
    expectTypeOf<OrderItem>().toEqualTypeOf<OrderItemDto>();
    expectTypeOf<Payment>().toEqualTypeOf<PaymentDto>();
    expectTypeOf<PaymentStatus>().toEqualTypeOf<PaymentDto['status']>();
    expectTypeOf<Fulfillment>().toEqualTypeOf<FulfillmentDto>();
    expectTypeOf<CheckoutResult>().toEqualTypeOf<{
      order: OrderDto;
      payment: PaymentDto | null;
      accessToken: string;
    }>();
    expectTypeOf<Page<string>>().toEqualTypeOf<ServerPage<string>>();
    expect(true).toBe(true);
  });

  it('content and core', () => {
    expectTypeOf<EntrySystemFields>().toEqualTypeOf<Pick<EntryDto, keyof EntrySystemFields>>();
    expectTypeOf<Media>().toEqualTypeOf<PublicMedia>();
    expectTypeOf<AccessToken['user']>().toEqualTypeOf<PublicUser>();
    expect(true).toBe(true);
  });
});
