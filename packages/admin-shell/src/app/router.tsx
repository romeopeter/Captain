import type { QueryClient } from '@tanstack/react-query';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Link,
  lazyRouteComponent,
  Outlet,
  type RouterHistory,
  redirect,
} from '@tanstack/react-router';
import { Compass } from 'lucide-react';
import { Empty } from '@/components/page';
import { Button } from '@/components/ui/button';
import { DashboardPage } from '@/features/dashboard/dashboard';
import { safeRedirect } from '@/lib/redirect';
import { sessionStore } from '@/lib/session';
import { LoginPage, SetupPage } from './auth-pages';
import { AppLayout } from './layout';

/**
 * Pages load on demand: the editor stack (Tiptap, ProseMirror, dnd-kit) only downloads for people
 * who open the content editor, and a commerce-only install never fetches it.
 */
const BuilderPage = lazyRouteComponent(() => import('@/features/content/builder'), 'BuilderPage');
const ContentIndexPage = lazyRouteComponent(
  () => import('@/features/content/manager'),
  'ContentIndexPage',
);
const EntriesPage = lazyRouteComponent(() => import('@/features/content/manager'), 'EntriesPage');
const EntryPage = lazyRouteComponent(() => import('@/features/content/manager'), 'EntryPage');
const CustomersPage = lazyRouteComponent(
  () => import('@/features/commerce/customers'),
  'CustomersPage',
);
const DiscountsPage = lazyRouteComponent(
  () => import('@/features/commerce/discounts'),
  'DiscountsPage',
);
const OrderDetailPage = lazyRouteComponent(
  () => import('@/features/commerce/orders'),
  'OrderDetailPage',
);
const OrdersPage = lazyRouteComponent(() => import('@/features/commerce/orders'), 'OrdersPage');
const ProductPage = lazyRouteComponent(
  () => import('@/features/commerce/product-detail'),
  'ProductPage',
);
const ProductsPage = lazyRouteComponent(
  () => import('@/features/commerce/products'),
  'ProductsPage',
);
const CommerceSettingsPage = lazyRouteComponent(
  () => import('@/features/commerce/settings'),
  'CommerceSettingsPage',
);
const InventoryPage = lazyRouteComponent(
  () => import('@/features/commerce/variants'),
  'InventoryPage',
);
const MediaPage = lazyRouteComponent(() => import('@/features/media/media-page'), 'MediaPage');
const RolesPage = lazyRouteComponent(() => import('@/features/settings/team'), 'RolesPage');
const UsersPage = lazyRouteComponent(() => import('@/features/settings/team'), 'UsersPage');
const WebhooksPage = lazyRouteComponent(
  () => import('@/features/settings/webhooks'),
  'WebhooksPage',
);

declare module '@tanstack/react-router' {
  interface StaticDataRouteOption {
    /** Breadcrumb label. */
    title?: string;
    /** Module that must be active for the page to render (else an explanation is shown). */
    module?: string;
    /** Permission required to open the page. */
    permission?: string;
  }
}

const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined);
const page = (value: unknown) => {
  const number = Number(value);
  return Number.isInteger(number) && number > 1 ? number : undefined;
};

function NotFound() {
  return (
    <Empty
      icon={<Compass />}
      title="Page not found"
      description="The page may belong to a module that is not installed."
      action={
        <Button asChild size="sm" variant="outline">
          <Link to="/">Go to the dashboard</Link>
        </Button>
      }
    />
  );
}

const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Outlet,
  notFoundComponent: NotFound,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'login',
  component: LoginPage,
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => ({
    redirect: safeRedirect(text(search.redirect)),
  }),
});
const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'setup',
  component: SetupPage,
});

/** Signed-in shell; every page below renders inside it. */
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  component: AppLayout,
  // Guard before rendering (never by rendering a redirect, which re-runs while navigation is pending).
  beforeLoad: ({ location }) => {
    if (sessionStore.token() === null)
      throw redirect({ to: '/login', search: { redirect: safeRedirect(location.href) } });
  },
});
const child = appRoute;

const dashboardRoute = createRoute({
  getParentRoute: () => child,
  path: '/',
  component: DashboardPage,
  staticData: { title: 'Dashboard' },
});
const mediaRoute = createRoute({
  getParentRoute: () => child,
  path: 'media',
  component: MediaPage,
  staticData: { title: 'Media Library', permission: 'core.media.read' },
});
const usersRoute = createRoute({
  getParentRoute: () => child,
  path: 'settings/users',
  component: UsersPage,
  staticData: { title: 'Users', permission: 'core.users.read' },
});
const rolesRoute = createRoute({
  getParentRoute: () => child,
  path: 'settings/roles',
  component: RolesPage,
  staticData: { title: 'Roles & Permissions', permission: 'core.roles.read' },
});
const webhooksRoute = createRoute({
  getParentRoute: () => child,
  path: 'settings/webhooks',
  component: WebhooksPage,
  staticData: { title: 'Webhooks', permission: 'core.webhooks.read' },
});

// ---- content -------------------------------------------------------------------------------------
const contentRoute = createRoute({
  getParentRoute: () => child,
  path: 'content',
  component: ContentIndexPage,
  staticData: { title: 'Content', module: 'content', permission: 'content.entries.read' },
});
const builderRoute = createRoute({
  getParentRoute: () => child,
  path: 'content/builder',
  component: BuilderPage,
  staticData: {
    title: 'Content-Type Builder',
    module: 'content',
    permission: 'content.types.read',
  },
  validateSearch: (search: Record<string, unknown>): { type?: string; component?: string } => ({
    type: text(search.type),
    component: text(search.component),
  }),
});
const entriesRoute = createRoute({
  getParentRoute: () => child,
  path: 'content/$type',
  component: EntriesPage,
  staticData: { title: 'Content', module: 'content', permission: 'content.entries.read' },
  validateSearch: (
    search: Record<string, unknown>,
  ): { page?: number; q?: string; locale?: string } => ({
    page: page(search.page),
    q: text(search.q),
    locale: text(search.locale),
  }),
});
const entryRoute = createRoute({
  getParentRoute: () => child,
  path: 'content/$type/$id',
  component: EntryPage,
  staticData: { title: 'Content', module: 'content', permission: 'content.entries.read' },
  validateSearch: (search: Record<string, unknown>): { locale?: string } => ({
    locale: text(search.locale),
  }),
});

// ---- commerce ------------------------------------------------------------------------------------
const ordersRoute = createRoute({
  getParentRoute: () => child,
  path: 'commerce/orders',
  component: OrdersPage,
  staticData: { title: 'Orders', module: 'commerce', permission: 'commerce.orders.read' },
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    page?: number;
    q?: string;
    status?: string;
    paymentStatus?: string;
    customerId?: string;
  } => ({
    page: page(search.page),
    q: text(search.q),
    status: text(search.status),
    paymentStatus: text(search.paymentStatus),
    customerId: text(search.customerId),
  }),
});
const orderRoute = createRoute({
  getParentRoute: () => child,
  path: 'commerce/orders/$id',
  component: OrderDetailPage,
  staticData: { title: 'Orders', module: 'commerce', permission: 'commerce.orders.read' },
});
const productsRoute = createRoute({
  getParentRoute: () => child,
  path: 'commerce/products',
  component: ProductsPage,
  staticData: { title: 'Products', module: 'commerce', permission: 'commerce.products.read' },
  validateSearch: (
    search: Record<string, unknown>,
  ): { page?: number; q?: string; status?: string } => ({
    page: page(search.page),
    q: text(search.q),
    status: text(search.status),
  }),
});
const productRoute = createRoute({
  getParentRoute: () => child,
  path: 'commerce/products/$id',
  component: ProductPage,
  staticData: { title: 'Products', module: 'commerce', permission: 'commerce.products.read' },
  validateSearch: (search: Record<string, unknown>): { tab?: string } => ({
    tab: text(search.tab),
  }),
});
const inventoryRoute = createRoute({
  getParentRoute: () => child,
  path: 'commerce/inventory',
  component: InventoryPage,
  staticData: { title: 'Inventory', module: 'commerce', permission: 'commerce.inventory.read' },
});
const customersRoute = createRoute({
  getParentRoute: () => child,
  path: 'commerce/customers',
  component: CustomersPage,
  staticData: { title: 'Customers', module: 'commerce', permission: 'commerce.customers.read' },
});
const discountsRoute = createRoute({
  getParentRoute: () => child,
  path: 'commerce/discounts',
  component: DiscountsPage,
  staticData: { title: 'Discounts', module: 'commerce', permission: 'commerce.discounts.read' },
});
const commerceSettingsRoute = createRoute({
  getParentRoute: () => child,
  path: 'settings/commerce',
  component: CommerceSettingsPage,
  staticData: {
    title: 'Shipping & payments',
    module: 'commerce',
    permission: 'commerce.settings.read',
  },
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  setupRoute,
  appRoute.addChildren([
    dashboardRoute,
    mediaRoute,
    usersRoute,
    rolesRoute,
    webhooksRoute,
    contentRoute,
    builderRoute,
    entriesRoute,
    entryRoute,
    ordersRoute,
    orderRoute,
    productsRoute,
    productRoute,
    inventoryRoute,
    customersRoute,
    discountsRoute,
    commerceSettingsRoute,
  ]),
]);

/** The admin's mount path: injected by Captain in production, Vite's base in development. */
export function adminBasePath(): string {
  const meta =
    typeof document === 'undefined'
      ? null
      : document.querySelector('meta[name="cpt-admin-path"]')?.getAttribute('content');
  return (meta ?? import.meta.env.BASE_URL ?? '/').replace(/\/+$/, '') || '/';
}

export function createAppRouter(options: {
  queryClient: QueryClient;
  history?: RouterHistory;
  basepath?: string;
}) {
  return createRouter({
    routeTree,
    history: options.history,
    basepath: options.basepath ?? adminBasePath(),
    context: { queryClient: options.queryClient },
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    scrollRestoration: true,
  });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
