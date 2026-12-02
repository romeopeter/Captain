/**
 * Wire types of Captain's storefront and content APIs.
 *
 * They are written out here (not imported from server packages) so the SDK has no runtime or type
 * dependency on Captain's server code. `test/contract.test.ts` proves at compile time that they are
 * identical to the server's DTOs, so they cannot drift.
 */

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

// ---- storefront -----------------------------------------------------------------------------------

export interface Price {
  currency: string;
  /** Minor units: 150000 NGN = ₦1,500.00. */
  amount: number;
  compareAtAmount: number | null;
}

export interface MediaRef {
  id: string;
  url: string;
  alt: string | null;
  width: number | null;
  height: number | null;
}

export interface StoreVariant {
  id: string;
  sku: string;
  title: string;
  options: Record<string, string>;
  price: Price | null;
  inStock: boolean;
}

export interface StoreProduct<Expanded extends Record<string, unknown> = Record<string, unknown>> {
  id: string;
  handle: string;
  title: string;
  description: string | null;
  options: Array<{ name: string; values: string[] }>;
  thumbnail: MediaRef | null;
  images: MediaRef[];
  variants: StoreVariant[];
  priceRange: { min: number; max: number; currency: string } | null;
  /** Present when `expand` was requested. */
  expanded?: Expanded;
}

export interface Address {
  firstName: string;
  lastName: string;
  line1: string;
  line2?: string | null;
  city: string;
  state?: string | null;
  postalCode?: string | null;
  /** ISO 3166-1 alpha-2. */
  country: string;
  phone?: string | null;
}

export interface Totals {
  subtotal: number;
  discountTotal: number;
  shippingTotal: number;
  taxTotal: number;
  total: number;
}

export interface CartItem {
  id: string;
  variantId: string;
  productId: string;
  title: string;
  variantTitle: string;
  sku: string;
  thumbnail: MediaRef | null;
  quantity: number;
  unitPrice: number | null;
  total: number | null;
  available: boolean;
  problem: string | null;
}

export interface Cart {
  id: string;
  currency: string;
  status: 'active' | 'completed';
  email: string | null;
  customerId: string | null;
  shippingAddress: Address | null;
  billingAddress: Address | null;
  shippingOption: { id: string; name: string; amount: number | null } | null;
  discount: { code: string; type: 'percentage' | 'fixed'; value: number } | null;
  items: CartItem[];
  itemCount: number;
  totals: Totals;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShippingQuote {
  id: string;
  name: string;
  amount: number;
  currency: string;
}

export type PaymentStatus =
  | 'pending'
  | 'requires_action'
  | 'authorized'
  | 'captured'
  | 'failed'
  | 'canceled'
  | 'refunded';

export interface Payment {
  id: string;
  provider: string;
  amount: number;
  currency: string;
  status: PaymentStatus;
  reference: string;
  /** Send the shopper here when `status` is `requires_action`. */
  redirectUrl: string | null;
  error: string | null;
  capturedAt: string | null;
  createdAt: string;
}

export interface Fulfillment {
  id: string;
  provider: string;
  status: 'fulfilled' | 'shipped' | 'delivered' | 'canceled';
  trackingNumber: string | null;
  trackingUrl: string | null;
  shippedAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
}

export interface OrderItem {
  id: string;
  variantId: string | null;
  productId: string | null;
  title: string;
  variantTitle: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface Order {
  id: string;
  displayId: number;
  email: string;
  customerId: string | null;
  currency: string;
  status: 'pending' | 'confirmed' | 'completed' | 'canceled';
  paymentStatus: 'awaiting' | 'authorized' | 'captured' | 'failed' | 'canceled' | 'refunded';
  fulfillmentStatus: 'not_fulfilled' | 'fulfilled' | 'shipped' | 'delivered';
  items: OrderItem[];
  totals: Totals;
  shippingAddress: Address | null;
  billingAddress: Address | null;
  shippingMethod: { optionId: string; name: string; provider: string; amount: number } | null;
  discount: { id: string; code: string; type: 'percentage' | 'fixed'; value: number } | null;
  payments: Payment[];
  fulfillments: Fulfillment[];
  placedAt: string | null;
  canceledAt: string | null;
  completedAt: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CheckoutResult {
  order: Order;
  payment: Payment | null;
  /** Store it with the order: required to read the order later (`store.orders.get`). Shown once. */
  accessToken: string;
}

// ---- content --------------------------------------------------------------------------------------

export interface EntrySystemFields {
  /** Document id: the same for every locale and for draft/published versions. */
  id: string;
  locale: string | null;
  status: 'draft' | 'published';
  publicationState?: 'draft' | 'published' | 'modified';
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** An entry as returned by the content API: system keys plus the type's fields. */
export type ContentEntry<T> = EntrySystemFields & T;

export interface ContentList<T> {
  data: Array<ContentEntry<T>>;
  meta: { pagination: { page: number; pageSize: number; total: number; totalPages: number } };
}

/** A media library item, as returned when media references are populated. */
export interface Media {
  id: string;
  driver: string;
  key: string;
  url: string;
  filename: string;
  mimeType: string;
  size: number;
  width: number | null;
  height: number | null;
  alt: string | null;
  caption: string | null;
  variants: Array<{
    name: string;
    key: string;
    url: string;
    mimeType: string;
    format: string;
    width: number | null;
    height: number | null;
    size: number | null;
  }>;
  metadata: Record<string, unknown>;
  uploadedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContentTypeSchema {
  apiId: string;
  kind: 'collection' | 'single';
  /** The REST route, e.g. `/api/content/articles`. */
  route: string;
  displayName: string;
  localized: boolean;
  draftAndPublish: boolean;
  /** JSON Schema of the writable data. */
  schema: unknown;
}

export interface ContentSchemaResponse {
  types: ContentTypeSchema[];
}

export interface Localization {
  locale: string;
  status: 'draft' | 'published';
  publicationState: string | null;
  updatedAt: string;
}

export interface AccessToken {
  token: string;
  expiresAt: string;
  user: {
    id: string;
    email: string;
    displayName: string | null;
    roleId: string;
    isActive: boolean;
    lastLoginAt: string | null;
    createdAt: string;
    updatedAt: string;
  };
}
