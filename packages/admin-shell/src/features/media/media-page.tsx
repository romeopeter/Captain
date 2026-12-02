import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, ExternalLink, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { Field } from '@/components/form';
import { Page, PageHeader } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import { usePermissions } from '@/lib/auth';
import { formatBytes, formatDate } from '@/lib/format';
import type { PublicMedia } from '@/lib/types';
import { MediaBrowser, MediaIcon } from './media';

export function MediaPage() {
  const [open, setOpen] = useState<PublicMedia | null>(null);
  return (
    <Page wide>
      <PageHeader
        title="Media Library"
        description="Images are optimized on upload: responsive sizes and modern formats are generated automatically."
      />
      <MediaBrowser onOpen={setOpen} />
      <MediaSheet media={open} onClose={() => setOpen(null)} />
    </Page>
  );
}

function MediaSheet({ media, onClose }: { media: PublicMedia | null; onClose(): void }) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const { can } = usePermissions();
  const [alt, setAlt] = useState('');
  const [caption, setCaption] = useState('');
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  if (media !== null && loadedFor !== media.id) {
    setLoadedFor(media.id);
    setAlt(media.alt ?? '');
    setCaption(media.caption ?? '');
  }

  const save = useMutation({
    mutationFn: () =>
      api.patch<PublicMedia>(`/admin/media/${media?.id}`, {
        alt: alt || null,
        caption: caption || null,
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['media'] });
      toast.success('Saved');
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/admin/media/${media?.id}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['media'] });
      toast.success('Deleted');
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return (
    <Sheet open={media !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 sm:max-w-md">
        {media && (
          <>
            <SheetHeader className="border-b">
              <SheetTitle className="truncate pr-6">{media.filename}</SheetTitle>
              <SheetDescription>
                {media.mimeType} · {formatBytes(media.size)}
                {media.width ? ` · ${media.width}×${media.height}` : ''}
              </SheetDescription>
            </SheetHeader>
            <div className="flex-1 space-y-4 overflow-y-auto p-4">
              <div className="flex aspect-video items-center justify-center overflow-hidden rounded-md border bg-muted/40">
                {media.mimeType.startsWith('image/') ? (
                  <img
                    src={media.url}
                    alt={media.alt ?? ''}
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <MediaIcon mimeType={media.mimeType} className="size-10 text-muted-foreground" />
                )}
              </div>
              <Field
                label="Alternative text"
                description="Describes the image for screen readers and search engines."
              >
                {(id) => (
                  <Input
                    id={id}
                    value={alt}
                    onChange={(e) => setAlt(e.target.value)}
                    disabled={!can('core.media.write')}
                  />
                )}
              </Field>
              <Field label="Caption">
                {(id) => (
                  <Textarea
                    id={id}
                    value={caption}
                    onChange={(e) => setCaption(e.target.value)}
                    rows={3}
                    disabled={!can('core.media.write')}
                  />
                )}
              </Field>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard?.writeText(media.url);
                    toast.success('URL copied');
                  }}
                >
                  <Copy /> Copy URL
                </Button>
                <Button variant="outline" size="sm" asChild>
                  <a href={media.url} target="_blank" rel="noreferrer">
                    <ExternalLink /> Open
                  </a>
                </Button>
              </div>
              {media.variants.length > 0 && (
                <div>
                  <p className="mb-1.5 text-xs font-medium">Generated renditions</p>
                  <ul className="divide-y rounded-md border text-xs">
                    {media.variants.map((variant) => (
                      <li
                        key={variant.name}
                        className="flex items-center justify-between px-3 py-1.5"
                      >
                        <span className="font-mono">{variant.name}</span>
                        <span className="text-muted-foreground">
                          {variant.width}w · {variant.format}{' '}
                          {variant.size ? `· ${formatBytes(variant.size)}` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                Uploaded {formatDate(media.createdAt)}
              </p>
            </div>
            <SheetFooter className="flex-row border-t">
              {can('core.media.write') && (
                <Button
                  variant="ghost"
                  className="mr-auto text-destructive hover:text-destructive"
                  onClick={async () => {
                    if (
                      await confirm({
                        title: 'Delete this file?',
                        description: 'Content still referencing it will show it as missing.',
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
              {can('core.media.write') && (
                <Button onClick={() => save.mutate()} disabled={save.isPending}>
                  Save
                </Button>
              )}
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
