import { registerBridgeSlots } from '@/features/bridge/bridge';
import { registerCommerceSlots } from '@/features/commerce/register';
import { registerContentSlots } from '@/features/content/register';

/**
 * UI components for the slot contributions of Captain's first-party modules. Registering a component
 * does not show it: it renders only when the module is active and lists the contribution in its
 * manifest (and the user has the contribution's permission).
 */
export function registerBuiltinSlots(): void {
  registerCommerceSlots();
  registerContentSlots();
  registerBridgeSlots();
}
