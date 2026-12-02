import {
  Blocks,
  FileText,
  Images,
  LayoutDashboard,
  type LucideIcon,
  Package,
  Puzzle,
  ShieldCheck,
  ShoppingBag,
  TicketPercent,
  Truck,
  Users,
  UsersRound,
  Warehouse,
  Webhook,
} from 'lucide-react';

/**
 * Icons modules may name in their manifest (lucide names). A curated map keeps the bundle small;
 * unknown names fall back to a neutral puzzle piece instead of breaking navigation.
 */
const ICONS: Record<string, LucideIcon> = {
  'layout-dashboard': LayoutDashboard,
  images: Images,
  users: Users,
  'users-round': UsersRound,
  'shield-check': ShieldCheck,
  webhook: Webhook,
  'file-text': FileText,
  blocks: Blocks,
  'shopping-bag': ShoppingBag,
  package: Package,
  warehouse: Warehouse,
  'ticket-percent': TicketPercent,
  truck: Truck,
};

export function iconFor(name: string | undefined): LucideIcon {
  return (name !== undefined ? ICONS[name] : undefined) ?? Puzzle;
}
