import { slotRegistry } from '@/slots/registry';
import { RecentEntriesWidget } from './widgets';

export function registerContentSlots(): void {
  slotRegistry.register('dashboard.widgets', 'content.recent-entries', RecentEntriesWidget);
}
