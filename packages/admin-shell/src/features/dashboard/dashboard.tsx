import { useQuery } from '@tanstack/react-query';
import { Activity, Boxes, Database, LayoutDashboard } from 'lucide-react';
import { Empty, Page, PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { api } from '@/lib/api';
import { useManifest, useMe } from '@/lib/auth';
import { useSlot } from '@/slots/registry';

interface Health {
  status: 'ok' | 'degraded';
  version: string;
  uptimeSeconds: number;
  database: { dialect: string; driver: string; ok: boolean };
  events: { driver: string };
  modules: string[];
}

function greeting(): string {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

/** Dashboard: the `dashboard.widgets` slot, plus the system card every install has. */
export function DashboardPage() {
  const me = useMe();
  const widgets = useSlot('dashboard.widgets');
  const name = me.data?.user.displayName?.split(' ')[0];
  return (
    <Page wide>
      <PageHeader
        title={`${greeting()}${name ? `, ${name}` : ''}`}
        description="Here is what is happening in your workspace."
      />
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid gap-4">
          {widgets.length === 0 ? (
            <div className="rounded-lg border bg-card">
              <Empty
                icon={<LayoutDashboard />}
                title="No widgets"
                description="Enable content or commerce in cpt.config.ts and their dashboards appear here."
              />
            </div>
          ) : (
            widgets.map(({ contribution, Component }) => (
              <div key={contribution.id} data-widget={contribution.id}>
                <Component contribution={contribution} context={{}} />
              </div>
            ))
          )}
        </div>
        <SystemCard />
      </div>
    </Page>
  );
}

function SystemCard() {
  const manifest = useManifest();
  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => api.get<Health>('/health'),
    refetchInterval: 30_000,
  });
  const uptime = health.data ? formatUptime(health.data.uptimeSeconds) : '…';
  return (
    <section className="rounded-lg border bg-card">
      <header className="flex items-center justify-between border-b px-4 py-2.5">
        <h2 className="text-sm font-medium">System</h2>
        <Badge
          variant="outline"
          className={
            health.data?.status === 'ok' ? 'border-success/30 text-success' : 'border-warning/40'
          }
        >
          <span className="size-1.5 rounded-full bg-current" />{' '}
          {health.data?.status === 'ok' ? 'Healthy' : (health.data?.status ?? 'Checking')}
        </Badge>
      </header>
      <dl className="grid gap-2.5 p-4 text-[13px]">
        <div className="flex items-center justify-between gap-2">
          <dt className="flex items-center gap-1.5 text-muted-foreground">
            <Database className="size-3.5" /> Database
          </dt>
          <dd>
            {health.data ? `${health.data.database.dialect} (${health.data.database.driver})` : '…'}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt className="flex items-center gap-1.5 text-muted-foreground">
            <Activity className="size-3.5" /> Events
          </dt>
          <dd>{health.data?.events.driver ?? '…'}</dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt className="text-muted-foreground">Uptime</dt>
          <dd>{uptime}</dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt className="text-muted-foreground">Version</dt>
          <dd className="font-mono text-xs">{manifest.data?.version}</dd>
        </div>
      </dl>
      <div className="border-t px-4 py-3">
        <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Boxes className="size-3.5" /> Active modules
        </p>
        <ul className="grid gap-1.5" data-testid="active-modules">
          {manifest.data?.modules.map((module) => (
            <li key={module.name} className="text-[13px]">
              <span className="font-mono text-xs font-medium">{module.name}</span>
              {module.description && (
                <p className="line-clamp-2 text-xs text-muted-foreground">{module.description}</p>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function formatUptime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400)
    return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
  return `${Math.floor(seconds / 86_400)}d ${Math.floor((seconds % 86_400) / 3600)}h`;
}
