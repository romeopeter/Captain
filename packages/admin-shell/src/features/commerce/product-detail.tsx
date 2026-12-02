import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { ImagePlus, Loader2, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { Field } from '@/components/form';
import { ErrorState, Page, PageHeader, Section } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { MediaPickerDialog } from '@/features/media/media';
import { ApiError, api, errorMessage } from '@/lib/api';
import { usePermissions } from '@/lib/auth';
import { formatDate } from '@/lib/format';
import { usePageTitle } from '@/lib/page-title';
import type { ProductDto, ProductUpdate } from '@/lib/types';
import { useSlot } from '@/slots/registry';
import { NewProductForm } from './products';
import { productQuery } from './queries';

const productRoute = getRouteApi('/app/commerce/products/$id');

export function ProductPage() {
  const { id } = productRoute.useParams();
  return id === 'new' ? <NewProductForm /> : <ProductDetail id={id} />;
}

/**
 * The product editor. "Details" is built in; every other tab comes from the `product.detail.tabs`
 * slot: commerce contributes "Variants & pricing" and "Inventory", the 2cMS bridge contributes
 * "Story" only when content is enabled too.
 */
function ProductDetail({ id }: { id: string }) {
  const query = useQuery(productQuery(id));
  const tabs = useSlot('product.detail.tabs');
  const search = productRoute.useSearch();
  const navigate = useNavigate();
  const product = query.data;
  usePageTitle(product?.title ?? null);

  if (query.isError)
    return (
      <Page>
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      </Page>
    );
  if (product === undefined) {
    return (
      <Page>
        <Skeleton className="mb-4 h-7 w-56" />
        <Skeleton className="h-80 w-full" />
      </Page>
    );
  }

  return (
    <Page>
      <PageHeader
        back={{ to: '/commerce/products', label: 'Products' }}
        title={product.title}
        meta={<StatusBadge status={product.status} />}
        description={
          <span className="font-mono text-xs">
            /{product.handle} · {product.variants.length} variant
            {product.variants.length === 1 ? '' : 's'}
          </span>
        }
        actions={<ProductActions product={product} />}
      />
      <Tabs
        value={search.tab ?? 'details'}
        onValueChange={(tab) =>
          void navigate({
            to: '/commerce/products/$id',
            params: { id },
            search: { tab: tab === 'details' ? undefined : tab },
            replace: true,
          })
        }
      >
        <TabsList className="mb-3 h-9">
          <TabsTrigger value="details" className="px-3 text-[13px]">
            Details
          </TabsTrigger>
          {tabs.map(({ contribution }) => (
            <TabsTrigger
              key={contribution.id}
              value={contribution.id}
              className="px-3 text-[13px]"
              data-slot-id={contribution.id}
            >
              {contribution.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="details">
          <ProductDetailsForm key={product.updatedAt} product={product} />
        </TabsContent>
        {tabs.map(({ contribution, Component }) => (
          <TabsContent key={contribution.id} value={contribution.id}>
            <Component contribution={contribution} context={{ product }} />
          </TabsContent>
        ))}
      </Tabs>
    </Page>
  );
}

function ProductActions({ product }: { product: ProductDto }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const { can } = usePermissions();
  const setStatus = useMutation({
    mutationFn: (status: ProductDto['status']) =>
      api.patch<ProductDto>(`/admin/commerce/products/${product.id}`, { status }),
    onSuccess: (updated) => {
      client.setQueryData(productQuery(product.id).queryKey, updated);
      void client.invalidateQueries({ queryKey: ['commerce', 'products'] });
      toast.success(
        updated.status === 'published' ? 'Published: now for sale' : `Moved to ${updated.status}`,
      );
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/admin/commerce/products/${product.id}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['commerce'] });
      toast.success(`Deleted ${product.title}`);
      void navigate({ to: '/commerce/products' });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  if (!can('commerce.products.write')) return null;
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="size-8 text-muted-foreground hover:text-destructive"
        aria-label="Delete product"
        onClick={async () => {
          if (
            await confirm({
              title: `Delete ${product.title}?`,
              description:
                'Past orders keep their snapshots. Archiving keeps the product for reporting.',
              confirmLabel: 'Delete',
              destructive: true,
            })
          )
            remove.mutate();
        }}
      >
        <Trash2 />
      </Button>
      {product.status === 'published' ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => setStatus.mutate('draft')}
          disabled={setStatus.isPending}
        >
          Unpublish
        </Button>
      ) : (
        <Button
          size="sm"
          onClick={() => setStatus.mutate('published')}
          disabled={setStatus.isPending}
        >
          {setStatus.isPending && <Loader2 className="animate-spin" />}
          Publish
        </Button>
      )}
    </>
  );
}

function ProductDetailsForm({ product }: { product: ProductDto }) {
  const client = useQueryClient();
  const { can } = usePermissions();
  const editable = can('commerce.products.write');
  const [draft, setDraft] = useState({
    title: product.title,
    handle: product.handle,
    description: product.description ?? '',
    status: product.status,
    options: product.options,
  });
  const [media, setMedia] = useState({ thumbnail: product.thumbnail, images: product.images });
  const [picker, setPicker] = useState<'thumbnail' | 'images' | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [optionDraft, setOptionDraft] = useState({ name: '', values: '' });

  const save = useMutation({
    mutationFn: (update: ProductUpdate) =>
      api.patch<ProductDto>(`/admin/commerce/products/${product.id}`, update),
    onSuccess: (updated) => {
      client.setQueryData(productQuery(product.id).queryKey, updated);
      void client.invalidateQueries({ queryKey: ['commerce', 'products'] });
      setErrors({});
      toast.success('Product saved');
    },
    onError: (error) => {
      if (error instanceof ApiError && error.issues.length > 0) setErrors(error.fieldErrors());
      toast.error(errorMessage(error));
    },
  });

  const dirty =
    draft.title !== product.title ||
    draft.handle !== product.handle ||
    draft.description !== (product.description ?? '') ||
    draft.status !== product.status ||
    JSON.stringify(draft.options) !== JSON.stringify(product.options) ||
    media.thumbnail?.id !== product.thumbnail?.id ||
    media.images.map((m) => m.id).join() !== product.images.map((m) => m.id).join();

  const submit = () =>
    save.mutate({
      title: draft.title,
      handle: draft.handle,
      description: draft.description || null,
      status: draft.status,
      options: draft.options,
      thumbnailId: media.thumbnail?.id ?? null,
      imageIds: media.images.map((image) => image.id),
    });

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
      <div className="grid content-start gap-4">
        <Section title="General">
          <div className="grid gap-4">
            <Field label="Title" error={errors.title} required>
              {(id) => (
                <Input
                  id={id}
                  value={draft.title}
                  disabled={!editable}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                />
              )}
            </Field>
            <Field label="Handle" error={errors.handle}>
              {(id) => (
                <Input
                  id={id}
                  value={draft.handle}
                  disabled={!editable}
                  onChange={(e) => setDraft({ ...draft, handle: e.target.value })}
                  className="font-mono text-[13px]"
                />
              )}
            </Field>
            <Field label="Description" error={errors.description}>
              {(id) => (
                <Textarea
                  id={id}
                  rows={5}
                  value={draft.description}
                  disabled={!editable}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                />
              )}
            </Field>
          </div>
        </Section>
        <Section
          title="Media"
          actions={
            editable && (
              <Button variant="outline" size="sm" onClick={() => setPicker('images')}>
                <ImagePlus /> Add images
              </Button>
            )
          }
        >
          {media.images.length === 0 && media.thumbnail === null ? (
            <button
              type="button"
              disabled={!editable}
              onClick={() => setPicker('images')}
              className="flex w-full flex-col items-center justify-center gap-1 rounded-md border border-dashed py-8 text-[13px] text-muted-foreground hover:bg-muted/50"
            >
              <ImagePlus className="size-5" />
              Add product images from the Media Library
            </button>
          ) : (
            <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5">
              {[
                ...(media.thumbnail ? [media.thumbnail] : []),
                ...media.images.filter((image) => image.id !== media.thumbnail?.id),
              ].map((image) => (
                <li
                  key={image.id}
                  className="group relative aspect-square overflow-hidden rounded-md border bg-muted"
                >
                  <img src={image.url} alt={image.alt ?? ''} className="size-full object-cover" />
                  {media.thumbnail?.id === image.id ? (
                    <Badge className="absolute bottom-1 left-1 h-4 px-1 text-[10px]">
                      Thumbnail
                    </Badge>
                  ) : (
                    editable && (
                      <button
                        type="button"
                        className="absolute bottom-1 left-1 hidden rounded bg-background/90 px-1 text-[10px] group-hover:block"
                        onClick={() => setMedia({ ...media, thumbnail: image })}
                      >
                        Make thumbnail
                      </button>
                    )
                  )}
                  {editable && (
                    <button
                      type="button"
                      aria-label={`Remove ${image.alt ?? 'image'}`}
                      className="absolute top-1 right-1 hidden rounded-full bg-background/90 p-0.5 group-hover:block"
                      onClick={() =>
                        setMedia({
                          thumbnail: media.thumbnail?.id === image.id ? null : media.thumbnail,
                          images: media.images.filter((other) => other.id !== image.id),
                        })
                      }
                    >
                      <X className="size-3" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <MediaPickerDialog
            open={picker !== null}
            onOpenChange={(open) => !open && setPicker(null)}
            multiple={picker === 'images'}
            kinds={['image']}
            onSelect={(selected) => {
              const refs = selected.map((m) => ({
                id: m.id,
                url: m.url,
                alt: m.alt,
                width: m.width,
                height: m.height,
              }));
              const images = [
                ...media.images,
                ...refs.filter((ref) => !media.images.some((image) => image.id === ref.id)),
              ];
              setMedia({ thumbnail: media.thumbnail ?? refs[0] ?? null, images });
            }}
          />
        </Section>
        <Section title="Options" description="Variant dimensions such as Size or Colour (up to 5).">
          <ul className="mb-3 grid gap-2">
            {draft.options.map((option, index) => (
              <li
                key={option.name}
                className="flex items-center gap-2 rounded-md border px-3 py-2 text-[13px]"
              >
                <span className="w-24 font-medium">{option.name}</span>
                <div className="flex flex-1 flex-wrap gap-1">
                  {option.values.map((value) => (
                    <Badge key={value} variant="secondary" className="font-normal">
                      {value}
                    </Badge>
                  ))}
                </div>
                {editable && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    aria-label={`Remove option ${option.name}`}
                    onClick={() =>
                      setDraft({ ...draft, options: draft.options.filter((_, i) => i !== index) })
                    }
                  >
                    <X />
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {editable && draft.options.length < 5 && (
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Option name" className="w-32">
                {(id) => (
                  <Input
                    id={id}
                    value={optionDraft.name}
                    placeholder="Size"
                    onChange={(e) => setOptionDraft({ ...optionDraft, name: e.target.value })}
                    className="h-8"
                  />
                )}
              </Field>
              <Field label="Values (comma separated)" className="min-w-48 flex-1">
                {(id) => (
                  <Input
                    id={id}
                    value={optionDraft.values}
                    placeholder="S, M, L"
                    onChange={(e) => setOptionDraft({ ...optionDraft, values: e.target.value })}
                    className="h-8"
                  />
                )}
              </Field>
              <Button
                variant="outline"
                size="sm"
                disabled={!optionDraft.name.trim() || !optionDraft.values.trim()}
                onClick={() => {
                  const values = [
                    ...new Set(
                      optionDraft.values
                        .split(',')
                        .map((v) => v.trim())
                        .filter(Boolean),
                    ),
                  ];
                  setDraft({
                    ...draft,
                    options: [...draft.options, { name: optionDraft.name.trim(), values }],
                  });
                  setOptionDraft({ name: '', values: '' });
                }}
              >
                <Plus /> Add option
              </Button>
            </div>
          )}
          {errors.options && <p className="mt-2 text-xs text-destructive">{errors.options}</p>}
        </Section>
      </div>
      <div className="grid content-start gap-4">
        <Section title="Status">
          <Select
            value={draft.status}
            disabled={!editable}
            onValueChange={(status) =>
              setDraft({ ...draft, status: status as ProductDto['status'] })
            }
          >
            <SelectTrigger className="w-full" aria-label="Product status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="draft">Draft</SelectItem>
              <SelectItem value="published">Published</SelectItem>
              <SelectItem value="archived">Archived</SelectItem>
            </SelectContent>
          </Select>
        </Section>
        <Section title="Details">
          <dl className="grid gap-1.5 text-[13px]">
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Created</dt>
              <dd>{formatDate(product.createdAt)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Updated</dt>
              <dd>{formatDate(product.updatedAt)}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">ID</dt>
              <dd className="truncate font-mono text-xs">{product.id}</dd>
            </div>
          </dl>
        </Section>
        {editable && (
          <div className="sticky bottom-4 flex gap-2">
            <Button className="flex-1" onClick={submit} disabled={!dirty || save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" />}
              Save changes
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
