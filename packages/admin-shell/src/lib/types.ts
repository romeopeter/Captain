/**
 * Wire types of the admin API, imported *as types only* from the server packages: they are erased
 * at build time (no server code reaches the bundle), and they can never drift from the DTOs the
 * server actually returns. `verbatimModuleSyntax` + Biome's `useImportType` keep these imports type-only.
 */
export type {
  CartDto,
  CustomerDto,
  DiscountDto,
  DiscountInput,
  InventoryDto,
  OrderDto,
  PaymentDto,
  ProductDto,
  ProductInput,
  ProductUpdate,
  ShippingOptionDto,
  VariantDto,
  VariantInput,
} from '@cpt/commerce';
export type {
  ComponentDto,
  ContentTypeDto,
  EntryDto,
  FieldDefinition,
  FieldTypeInfo,
  PublicationState,
} from '@cpt/content';
export type {
  AdminManifest,
  Page,
  Principal,
  PublicMedia,
  PublicRole,
  PublicUser,
  PublicWebhook,
  PublicWebhookWithSecret,
  RegisteredPermission,
} from '@cpt/core';

import type { AdminManifest } from '@cpt/core';

export type NavItem = AdminManifest['navigation'][number];
export type SlotContribution = NonNullable<AdminManifest['slots'][string]>[number];

export interface AccessToken {
  token: string;
  expiresAt: string;
  user: import('@cpt/core').PublicUser;
}

export interface ProviderInfo {
  payment: Array<{ id: string; name: string; owner: string; currencies: string[] | null }>;
  fulfillment: Array<{ id: string; name: string; owner: string }>;
  currencies: string[];
}

export interface EntryList {
  data: import('@cpt/content').EntryDto[];
  meta: { pagination: { page: number; pageSize: number; total: number; totalPages: number } };
}

export interface Localization {
  locale: string;
  status: 'draft' | 'published';
  publicationState: string | null;
  updatedAt: string;
}
