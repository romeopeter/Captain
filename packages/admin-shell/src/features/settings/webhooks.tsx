import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, KeyRound, Loader2, Plus, Send, Trash2, Webhook } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { type Column, DataTable } from '@/components/data-table';
import { Field } from '@/components/form';
import { Empty, Page, PageHeader } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, api, errorMessage } from '@/lib/api';
import { usePermissions } from '@/lib/auth';
import { timeAgo } from '@/lib/format';
import type { PublicWebhook, PublicWebhookWithSecret } from '@/lib/types';

const webhooksQuery = {
  queryKey: ['core', 'webhooks'] as const,
  queryFn: () => api.get<PublicWebhook[]>('/admin/webhooks'),
};

export function WebhooksPage() {
  const { can } = usePermissions();
  const webhooks = useQuery(webhooksQuery);
  const [editing, setEditing] = useState<PublicWebhook | 'new' | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const columns: Array<Column<PublicWebhook>> = [
    {
      id: 'name',
      header: 'Endpoint',
      cell: ({ row }) => (
        <div className="min-w-0">
          <p className="font-medium">{row.original.name}</p>
          <p className="max-w-md truncate font-mono text-xs text-muted-foreground">
            {row.original.url}
          </p>
        </div>
      ),
    },
    {
      id: 'events',
      header: 'Events',
      cell: ({ row }) => (
        <div className="flex flex-wrap gap-1">
          {row.original.events.slice(0, 3).map((event) => (
            <Badge key={event} variant="secondary" className="font-mono text-[10px]">
              {event}
            </Badge>
          ))}
          {row.original.events.length > 3 && (
            <span className="text-xs text-muted-foreground">+{row.original.events.length - 3}</span>
          )}
        </div>
      ),
    },
    {
      id: 'delivery',
      header: 'Last delivery',
      cell: ({ row }) =>
        row.original.lastDeliveredAt ? (
          <span
            className={row.original.failureCount > 0 ? 'text-destructive' : 'text-muted-foreground'}
          >
            {row.original.lastStatus ?? 'error'} · {timeAgo(row.original.lastDeliveredAt)}
            {row.original.failureCount > 0 && ` · ${row.original.failureCount} failing`}
          </span>
        ) : (
          <span className="text-muted-foreground">Never</span>
        ),
    },
    {
      id: 'status',
      header: 'Status',
      cell: ({ row }) => <StatusBadge status={row.original.enabled ? 'enabled' : 'disabled'} />,
      meta: { className: 'w-28' },
    },
  ];
  return (
    <Page>
      <PageHeader
        title="Webhooks"
        description="Signed HTTP callbacks for events (X-CPT-Signature, HMAC-SHA256). Use patterns like order.* or *."
        actions={
          can('core.webhooks.write') && (
            <Button size="sm" onClick={() => setEditing('new')}>
              <Plus /> Add endpoint
            </Button>
          )
        }
      />
      <DataTable
        columns={columns}
        data={webhooks.data}
        loading={webhooks.isPending}
        rowKey={(webhook) => webhook.id}
        onRowClick={can('core.webhooks.write') ? setEditing : undefined}
        empty={
          <Empty
            icon={<Webhook />}
            title="No webhooks"
            description="Notify your systems when orders are placed or content is published."
          />
        }
      />
      <Sheet open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <SheetContent className="w-full gap-0 sm:max-w-md">
          {editing !== null && (
            <WebhookForm
              key={editing === 'new' ? 'new' : editing.id}
              webhook={editing === 'new' ? null : editing}
              onDone={(newSecret) => {
                setEditing(null);
                if (newSecret) setSecret(newSecret);
              }}
            />
          )}
        </SheetContent>
      </Sheet>
      <Dialog open={secret !== null} onOpenChange={(open) => !open && setSecret(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Signing secret</DialogTitle>
            <DialogDescription>
              Copy it now: it is shown only once. Verify deliveries with verifyWebhookSignature()
              from @cpt/core.
            </DialogDescription>
          </DialogHeader>
          <code className="block rounded-md border bg-muted px-3 py-2 font-mono text-xs break-all">
            {secret}
          </code>
          <DialogFooter>
            <Button
              onClick={() => {
                void navigator.clipboard?.writeText(secret ?? '');
                toast.success('Secret copied');
              }}
            >
              <Copy /> Copy secret
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Page>
  );
}

function WebhookForm({
  webhook,
  onDone,
}: {
  webhook: PublicWebhook | null;
  onDone(secret?: string): void;
}) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const [form, setForm] = useState({
    name: webhook?.name ?? '',
    url: webhook?.url ?? '',
    events: (webhook?.events ?? ['*']).join('\n'),
    enabled: webhook?.enabled ?? true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const invalidate = () => void client.invalidateQueries({ queryKey: webhooksQuery.queryKey });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: form.name,
        url: form.url,
        enabled: form.enabled,
        events: form.events
          .split(/[\n,]/)
          .map((e) => e.trim())
          .filter(Boolean),
      };
      return webhook
        ? api.patch<PublicWebhook>(`/admin/webhooks/${webhook.id}`, body)
        : api.post<PublicWebhookWithSecret>('/admin/webhooks', body);
    },
    onSuccess: (saved) => {
      invalidate();
      toast.success(webhook ? 'Webhook saved' : 'Webhook created');
      onDone((saved as Partial<PublicWebhookWithSecret>).secret);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.issues.length > 0) setErrors(error.fieldErrors());
      else toast.error(errorMessage(error));
    },
  });
  const test = useMutation({
    mutationFn: () =>
      api.post<{ ok: boolean; status: number | null; error: string | null; durationMs: number }>(
        `/admin/webhooks/${webhook?.id}/test`,
      ),
    onSuccess: (result) => {
      invalidate();
      if (result.ok) toast.success(`Delivered: HTTP ${result.status} in ${result.durationMs} ms`);
      else toast.error(`Delivery failed: ${result.error ?? `HTTP ${result.status}`}`);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const rotate = useMutation({
    mutationFn: () =>
      api.post<PublicWebhookWithSecret>(`/admin/webhooks/${webhook?.id}/rotate-secret`),
    onSuccess: (saved) => onDone(saved.secret),
    onError: (error) => toast.error(errorMessage(error)),
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/admin/webhooks/${webhook?.id}`),
    onSuccess: () => {
      invalidate();
      toast.success('Webhook deleted');
      onDone();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>{webhook ? webhook.name : 'New webhook'}</SheetTitle>
        <SheetDescription>Deliveries retry with exponential backoff on failure.</SheetDescription>
      </SheetHeader>
      <div className="grid flex-1 content-start gap-4 overflow-y-auto p-4">
        <Field label="Name" error={errors.name} required>
          {(id) => (
            <Input
              id={id}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Order sync"
            />
          )}
        </Field>
        <Field label="URL" error={errors.url} required>
          {(id) => (
            <Input
              id={id}
              type="url"
              value={form.url}
              onChange={(e) => setForm({ ...form, url: e.target.value })}
              placeholder="https://example.com/hooks/captain"
              className="font-mono text-[13px]"
            />
          )}
        </Field>
        <Field
          label="Events"
          error={errors.events}
          description="One pattern per line: order.placed, content.entry.*, or * for everything."
        >
          {(id) => (
            <Textarea
              id={id}
              rows={4}
              value={form.events}
              onChange={(e) => setForm({ ...form, events: e.target.value })}
              className="font-mono text-xs"
            />
          )}
        </Field>
        <label className="flex items-center justify-between rounded-md border px-3 py-2 text-[13px]">
          Enabled
          <Switch
            checked={form.enabled}
            onCheckedChange={(enabled) => setForm({ ...form, enabled })}
          />
        </label>
        {webhook && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => test.mutate()}
              disabled={test.isPending}
            >
              {test.isPending ? <Loader2 className="animate-spin" /> : <Send />} Send test event
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                if (
                  await confirm({
                    title: 'Rotate the signing secret?',
                    description: 'The current secret stops working immediately.',
                    confirmLabel: 'Rotate',
                  })
                )
                  rotate.mutate();
              }}
            >
              <KeyRound /> Rotate secret
            </Button>
          </div>
        )}
      </div>
      <SheetFooter className="flex-row border-t">
        {webhook && (
          <Button
            variant="ghost"
            className="mr-auto text-destructive hover:text-destructive"
            onClick={async () => {
              if (
                await confirm({
                  title: `Delete ${webhook.name}?`,
                  confirmLabel: 'Delete',
                  destructive: true,
                })
              )
                remove.mutate();
            }}
          >
            <Trash2 /> Delete
          </Button>
        )}
        <Button onClick={() => save.mutate()} disabled={save.isPending}>
          {save.isPending && <Loader2 className="animate-spin" />}
          {webhook ? 'Save' : 'Create webhook'}
        </Button>
      </SheetFooter>
    </>
  );
}
