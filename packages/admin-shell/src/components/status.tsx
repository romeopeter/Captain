import { Badge } from '@/components/ui/badge';
import { humanize } from '@/lib/format';
import { cn } from '@/lib/utils';

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'accent';

const TONES: Record<Tone, string> = {
  neutral: 'border-border bg-muted text-muted-foreground',
  success: 'border-success/25 bg-success/10 text-success',
  warning:
    'border-warning/30 bg-warning/12 text-[color-mix(in_oklch,var(--warning),black_35%)] dark:text-warning',
  danger: 'border-destructive/25 bg-destructive/10 text-destructive',
  info: 'border-primary/20 bg-primary/8 text-primary',
  accent: 'border-chart-2/25 bg-chart-2/10 text-chart-2',
};

const STATUS_TONES: Record<string, Tone> = {
  // generic
  active: 'success',
  inactive: 'neutral',
  enabled: 'success',
  disabled: 'neutral',
  // publication
  draft: 'neutral',
  published: 'success',
  modified: 'warning',
  archived: 'neutral',
  // orders
  pending: 'warning',
  confirmed: 'info',
  completed: 'success',
  canceled: 'neutral',
  // payments
  awaiting: 'warning',
  requires_action: 'warning',
  authorized: 'info',
  captured: 'success',
  failed: 'danger',
  refunded: 'accent',
  // fulfillment
  not_fulfilled: 'neutral',
  fulfilled: 'info',
  shipped: 'info',
  delivered: 'success',
};

export function StatusBadge({
  status,
  label,
  tone,
  className,
}: {
  status: string;
  label?: string;
  tone?: Tone;
  className?: string;
}) {
  return (
    <Badge
      variant="outline"
      className={cn(
        'h-5 gap-1 rounded-full px-2 font-medium',
        TONES[tone ?? STATUS_TONES[status] ?? 'neutral'],
        className,
      )}
    >
      <span className="size-1.5 rounded-full bg-current opacity-80" aria-hidden />
      {label ?? humanize(status)}
    </Badge>
  );
}
