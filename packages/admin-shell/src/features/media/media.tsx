import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, FileAudio, FileText, FileVideo, ImageIcon, Loader2, Upload } from 'lucide-react';
import { type DragEvent, useRef, useState } from 'react';
import { toast } from 'sonner';
import { SearchInput } from '@/components/form';
import { Empty } from '@/components/page';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { api, errorMessage } from '@/lib/api';
import { formatBytes } from '@/lib/format';
import type { Page, PublicMedia } from '@/lib/types';
import { cn } from '@/lib/utils';

export type MediaKind = 'image' | 'video' | 'audio' | 'document';

export const mediaQuery = (params: { page: number; search?: string; kind?: MediaKind }) => ({
  queryKey: ['media', params] as const,
  queryFn: () => api.get<Page<PublicMedia>>('/admin/media', { pageSize: 40, ...params }),
});

export const mediaItemQuery = (id: string) => ({
  queryKey: ['media', 'item', id] as const,
  queryFn: () => api.get<PublicMedia>(`/admin/media/${id}`),
});

/** A small rendition for grids: the narrowest generated variant that is still sharp enough. */
export function thumbnailUrl(
  media: Pick<PublicMedia, 'url' | 'variants' | 'mimeType'>,
  minWidth = 240,
): string | null {
  if (!media.mimeType.startsWith('image/')) return null;
  const candidates = media.variants
    .filter((variant) => (variant.width ?? 0) >= minWidth)
    .sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return candidates[0]?.url ?? media.url;
}

export function MediaIcon({ mimeType, className }: { mimeType: string; className?: string }) {
  const Icon = mimeType.startsWith('image/')
    ? ImageIcon
    : mimeType.startsWith('video/')
      ? FileVideo
      : mimeType.startsWith('audio/')
        ? FileAudio
        : FileText;
  return <Icon className={className} />;
}

export function useUpload() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (files: File[]) => {
      const uploaded: PublicMedia[] = [];
      for (const file of files) {
        const form = new FormData();
        form.set('file', file);
        uploaded.push(await api.upload<PublicMedia>('/admin/media', form));
      }
      return uploaded;
    },
    onSuccess: (uploaded) => {
      void client.invalidateQueries({ queryKey: ['media'] });
      toast.success(
        uploaded.length === 1
          ? `Uploaded ${uploaded[0]?.filename}`
          : `Uploaded ${uploaded.length} files`,
      );
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
}

/** Grid browser with search, type filter, drag-and-drop upload and (optional) selection. */
export function MediaBrowser(props: {
  kinds?: MediaKind[];
  selected?: ReadonlySet<string>;
  onToggle?: (media: PublicMedia) => void;
  onOpen?: (media: PublicMedia) => void;
  compact?: boolean;
}) {
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<MediaKind | 'all'>(
    props.kinds?.length === 1 ? (props.kinds[0] as MediaKind) : 'all',
  );
  const [page, setPage] = useState(1);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const upload = useUpload();
  const query = useQuery({
    ...mediaQuery({ page, search: search || undefined, kind: kind === 'all' ? undefined : kind }),
    placeholderData: keepPreviousData,
  });

  const onFiles = (files: FileList | null) => {
    const list = [...(files ?? [])];
    if (list.length === 0) return;
    upload.mutate(list, {
      onSuccess: (uploaded) => {
        for (const media of uploaded) props.onToggle?.(media);
      },
    });
  };
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    onFiles(event.dataTransfer.files);
  };

  return (
    <section
      aria-label="Media library (drop files here to upload)"
      className={cn(
        'relative flex min-h-0 flex-col gap-3',
        dragging && 'ring-2 ring-primary ring-offset-2 ring-offset-background rounded-lg',
      )}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          value={search}
          onChange={(value) => {
            setSearch(value);
            setPage(1);
          }}
          placeholder="Search files"
          className="w-60"
        />
        {(props.kinds === undefined || props.kinds.length > 1) && (
          <Select
            value={kind}
            onValueChange={(value) => {
              setKind(value as MediaKind | 'all');
              setPage(1);
            }}
          >
            <SelectTrigger size="sm" className="w-32 text-[13px]" aria-label="File type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All files</SelectItem>
              {(props.kinds ?? ['image', 'video', 'audio', 'document']).map((k) => (
                <SelectItem key={k} value={k} className="capitalize">
                  {k}s
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden text-xs text-muted-foreground sm:inline">
            Drop files anywhere here
          </span>
          <Button size="sm" onClick={() => input.current?.click()} disabled={upload.isPending}>
            {upload.isPending ? <Loader2 className="animate-spin" /> : <Upload />}
            Upload
          </Button>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              onFiles(event.target.files);
              event.target.value = '';
            }}
            data-testid="media-upload-input"
          />
        </div>
      </div>

      {query.isPending ? (
        <div
          className={cn(
            'grid gap-3',
            props.compact
              ? 'grid-cols-3 sm:grid-cols-5'
              : 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-6',
          )}
        >
          {Array.from({ length: 10 }, (_, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static skeletons.
            <Skeleton key={index} className="aspect-square rounded-md" />
          ))}
        </div>
      ) : query.data?.items.length === 0 ? (
        <Empty
          icon={<ImageIcon />}
          title={search ? 'No matching files' : 'No files yet'}
          description="Upload images, videos or documents, or drop them here."
        />
      ) : (
        <ul
          className={cn(
            'grid gap-3',
            props.compact
              ? 'grid-cols-3 sm:grid-cols-5'
              : 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-6',
          )}
        >
          {query.data?.items.map((media) => {
            const isSelected = props.selected?.has(media.id) ?? false;
            const thumb = thumbnailUrl(media);
            return (
              <li key={media.id}>
                <button
                  type="button"
                  onClick={() => (props.onToggle ? props.onToggle(media) : props.onOpen?.(media))}
                  className={cn(
                    'group relative block w-full overflow-hidden rounded-md border bg-muted/40 text-left outline-none transition focus-visible:ring-2 focus-visible:ring-ring',
                    isSelected && 'border-primary ring-2 ring-primary',
                  )}
                  aria-pressed={props.onToggle ? isSelected : undefined}
                  aria-label={media.filename}
                >
                  <div className="flex aspect-square items-center justify-center overflow-hidden">
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={media.alt ?? ''}
                        loading="lazy"
                        className="size-full object-cover transition group-hover:scale-[1.02]"
                      />
                    ) : (
                      <MediaIcon
                        mimeType={media.mimeType}
                        className="size-8 text-muted-foreground"
                      />
                    )}
                  </div>
                  <div className="border-t bg-card px-2 py-1.5">
                    <p className="truncate text-xs font-medium">{media.filename}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {media.width && media.height ? `${media.width}×${media.height} · ` : ''}
                      {formatBytes(media.size)}
                    </p>
                  </div>
                  {isSelected && (
                    <span className="absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <Check className="size-3" />
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {query.data && query.data.totalPages > 1 && (
        <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
          <span>
            Page {page} of {query.data.totalPages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= query.data.totalPages}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </section>
  );
}

/** The Media Library modal: pick one or many files (uploading new ones on the way). */
export function MediaPickerDialog(props: {
  open: boolean;
  onOpenChange(open: boolean): void;
  multiple?: boolean;
  kinds?: MediaKind[];
  initial?: readonly string[];
  onSelect(media: PublicMedia[]): void;
}) {
  const [picked, setPicked] = useState<Map<string, PublicMedia>>(new Map());
  const toggle = (media: PublicMedia) => {
    setPicked((current) => {
      const next = new Map(props.multiple ? current : []);
      if (current.has(media.id)) next.delete(media.id);
      else next.set(media.id, media);
      return next;
    });
  };
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) setPicked(new Map());
        props.onOpenChange(open);
      }}
    >
      <DialogContent className="flex max-h-[85svh] flex-col gap-4 sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Media Library</DialogTitle>
          <DialogDescription>
            {props.multiple ? 'Select one or more files.' : 'Select a file.'} New uploads are
            selected automatically.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-0.5">
          <MediaBrowser
            kinds={props.kinds}
            selected={new Set(picked.keys())}
            onToggle={toggle}
            compact
          />
        </div>
        <DialogFooter className="items-center">
          <span className="mr-auto text-xs text-muted-foreground">{picked.size} selected</span>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={picked.size === 0}
            onClick={() => {
              props.onSelect([...picked.values()]);
              setPicked(new Map());
              props.onOpenChange(false);
            }}
          >
            {props.multiple
              ? `Add ${picked.size || ''} file${picked.size === 1 ? '' : 's'}`
              : 'Select'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
