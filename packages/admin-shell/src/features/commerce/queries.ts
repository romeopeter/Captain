import { api } from '@/lib/api';
import type {
  CustomerDto,
  DiscountDto,
  InventoryDto,
  OrderDto,
  Page,
  ProductDto,
  ProviderInfo,
  ShippingOptionDto,
} from '@/lib/types';

export interface ListParams {
  page: number;
  pageSize?: number;
  q?: string;
  status?: string;
  paymentStatus?: string;
}

const list =
  <T>(path: string, params: ListParams) =>
  () =>
    api.get<Page<T>>(path, { pageSize: 25, ...params });

export const productsQuery = (params: ListParams) => ({
  queryKey: ['commerce', 'products', params] as const,
  queryFn: list<ProductDto>('/admin/commerce/products', params),
});

export const productQuery = (id: string) => ({
  queryKey: ['commerce', 'product', id] as const,
  queryFn: () => api.get<ProductDto>(`/admin/commerce/products/${id}`),
});

export const ordersQuery = (params: ListParams) => ({
  queryKey: ['commerce', 'orders', params] as const,
  queryFn: list<OrderDto>('/admin/commerce/orders', params),
});

export const orderQuery = (id: string) => ({
  queryKey: ['commerce', 'order', id] as const,
  queryFn: () => api.get<OrderDto>(`/admin/commerce/orders/${id}`),
});

export const inventoryQuery = (params: ListParams) => ({
  queryKey: ['commerce', 'inventory', params] as const,
  queryFn: list<InventoryDto>('/admin/commerce/inventory', params),
});

export const customersQuery = (params: ListParams) => ({
  queryKey: ['commerce', 'customers', params] as const,
  queryFn: list<CustomerDto>('/admin/commerce/customers', params),
});

export const discountsQuery = (params: ListParams) => ({
  queryKey: ['commerce', 'discounts', params] as const,
  queryFn: list<DiscountDto>('/admin/commerce/discounts', params),
});

export const shippingOptionsQuery = {
  queryKey: ['commerce', 'shipping-options'] as const,
  queryFn: () => api.get<ShippingOptionDto[]>('/admin/commerce/shipping-options'),
};

export const providersQuery = {
  queryKey: ['commerce', 'providers'] as const,
  queryFn: () => api.get<ProviderInfo>('/admin/commerce/providers'),
  staleTime: 5 * 60_000,
};
