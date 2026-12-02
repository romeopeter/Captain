import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  FilePlus2,
  FileText,
  LogOut,
  Moon,
  Package,
  PackagePlus,
  Plus,
  ShoppingBag,
  Sun,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { iconFor } from '@/components/icon';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command';
import { contentTypesQuery, entryRoute } from '@/features/content/queries';
import { api } from '@/lib/api';
import { logout, useManifest, usePermissions } from '@/lib/auth';
import { formatMoney } from '@/lib/format';
import { useTheme } from '@/lib/theme';
import type { OrderDto, Page, ProductDto } from '@/lib/types';

/** Global ⌘K / Ctrl+K palette: navigation, creation shortcuts and live search, all manifest-driven. */
export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const theme = useTheme();
  const { data: manifest } = useManifest();
  const { can, isActive } = usePermissions();
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onOpenChange]);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 200);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    if (!open) setSearch('');
  }, [open]);

  const contentOn = isActive('content') && can('content.entries.read');
  const types = useQuery({ ...contentTypesQuery, enabled: open && contentOn });
  const searchable = debounced.length >= 2;
  const products = useQuery({
    queryKey: ['palette', 'products', debounced],
    queryFn: () =>
      api.get<Page<ProductDto>>('/admin/commerce/products', { q: debounced, pageSize: 5 }),
    enabled: open && searchable && isActive('commerce') && can('commerce.products.read'),
  });
  const orders = useQuery({
    queryKey: ['palette', 'orders', debounced],
    queryFn: () => api.get<Page<OrderDto>>('/admin/commerce/orders', { q: debounced, pageSize: 5 }),
    enabled: open && searchable && isActive('commerce') && can('commerce.orders.read'),
  });

  const go = (to: string, params?: Record<string, string>) => {
    onOpenChange(false);
    void navigate({ to, params });
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Command palette"
      description="Jump to a page, create something or search"
    >
      <CommandInput
        placeholder="Type a command or search…"
        value={search}
        onValueChange={setSearch}
      />
      <CommandList className="max-h-[420px]">
        <CommandEmpty>No results.</CommandEmpty>
        {(products.data?.items.length ?? 0) > 0 && (
          <CommandGroup heading="Products">
            {products.data?.items.map((product) => (
              <CommandItem
                key={product.id}
                value={`product ${product.title} ${product.handle} ${debounced}`}
                onSelect={() => go('/commerce/products/$id', { id: product.id })}
              >
                <Package />
                <span className="truncate">{product.title}</span>
                <span className="ml-auto text-xs text-muted-foreground">
                  {product.variants.length} variants
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {(orders.data?.items.length ?? 0) > 0 && (
          <CommandGroup heading="Orders">
            {orders.data?.items.map((order) => (
              <CommandItem
                key={order.id}
                value={`order #${order.displayId} ${order.email} ${debounced}`}
                onSelect={() => go('/commerce/orders/$id', { id: order.id })}
              >
                <ShoppingBag />
                <span>#{order.displayId}</span>
                <span className="truncate text-muted-foreground">{order.email}</span>
                <span className="ml-auto text-xs tabular-nums">
                  {formatMoney(order.totals.total, order.currency)}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        <CommandGroup heading="Go to">
          {manifest?.navigation.map((item) => {
            const Icon = iconFor(item.icon);
            return (
              <CommandItem
                key={item.id}
                value={`go ${item.label} ${item.module}`}
                onSelect={() => go(item.path)}
              >
                <Icon />
                {item.label}
              </CommandItem>
            );
          })}
          {contentOn &&
            types.data?.map((type) => (
              <CommandItem
                key={type.id}
                value={`content ${type.displayName} ${type.apiId}`}
                onSelect={() => go('/content/$type', { type: entryRoute(type) })}
              >
                <FileText />
                {type.displayName}
                <CommandShortcut>Content</CommandShortcut>
              </CommandItem>
            ))}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="Create">
          {isActive('commerce') && can('commerce.products.write') && (
            <CommandItem
              value="create new product"
              onSelect={() => go('/commerce/products/$id', { id: 'new' })}
            >
              <PackagePlus />
              New product
            </CommandItem>
          )}
          {isActive('content') && can('content.types.write') && (
            <CommandItem
              value="create new content type builder"
              onSelect={() => go('/content/builder')}
            >
              <Plus />
              New content type
            </CommandItem>
          )}
          {contentOn &&
            can('content.entries.write') &&
            types.data
              ?.filter((type) => type.kind === 'collection')
              .map((type) => (
                <CommandItem
                  key={type.id}
                  value={`create new ${type.displayName} entry`}
                  onSelect={() => go('/content/$type/$id', { type: entryRoute(type), id: 'new' })}
                >
                  <FilePlus2 />
                  New {type.displayName}
                </CommandItem>
              ))}
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="Preferences">
          <CommandItem
            value="toggle theme dark light mode"
            onSelect={() => {
              theme.toggle();
              onOpenChange(false);
            }}
          >
            {theme.resolved === 'dark' ? <Sun /> : <Moon />}
            Switch to {theme.resolved === 'dark' ? 'light' : 'dark'} theme
          </CommandItem>
          <CommandItem
            value="sign out log out"
            onSelect={() => {
              logout(client);
              go('/login');
            }}
          >
            <LogOut />
            Sign out
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
