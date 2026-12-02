import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import {
  Blocks,
  Box,
  Braces,
  CalendarDays,
  FileText,
  Hash,
  ImageIcon,
  LayoutList,
  Link2,
  ListChecks,
  Loader2,
  Lock,
  type LucideIcon,
  Package,
  Pencil,
  Pilcrow,
  Plus,
  Puzzle,
  Settings2,
  ToggleLeft,
  Trash2,
  Type,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { Field } from '@/components/form';
import { Empty, Page, PageHeader } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, api, errorMessage } from '@/lib/api';
import { usePermissions } from '@/lib/auth';
import { humanize, slugify } from '@/lib/format';
import type { ComponentDto, ContentTypeDto, FieldDefinition, FieldTypeInfo } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useFieldTypeEditors } from '@/slots/registry';
import { type OptionSchema, OptionsForm } from './options-form';
import { componentsQuery, contentTypesQuery, fieldTypesQuery } from './queries';
import { SortableList, useListKeys } from './sortable';

export interface BuilderSearch {
  type?: string;
  component?: string;
}

const builderRoute = getRouteApi('/app/content/builder');

type Target =
  | { kind: 'type'; item: ContentTypeDto | null }
  | { kind: 'component'; item: ComponentDto | null };

/** Content-Type Builder: types and components on the left, the selected definition on the right. */
export function BuilderPage() {
  const search = builderRoute.useSearch();
  const navigate = useNavigate();
  const types = useQuery(contentTypesQuery);
  const components = useQuery(componentsQuery);
  const { can } = usePermissions();
  const [creating, setCreating] = useState<'type' | 'component' | null>(null);

  const selectedType = types.data?.find((type) => type.apiId === search.type);
  const selectedComponent = components.data?.find(
    (component) => component.uid === search.component,
  );
  const target: Target | null = selectedType
    ? { kind: 'type', item: selectedType }
    : selectedComponent
      ? { kind: 'component', item: selectedComponent }
      : null;
  const select = (next: BuilderSearch) =>
    void navigate({ to: '/content/builder', search: next, replace: true });

  const groups: Array<{
    title: string;
    items: Array<{
      key: string;
      label: string;
      meta?: string;
      icon: ReactNode;
      active: boolean;
      locked: boolean;
      onClick(): void;
    }>;
  }> = [
    {
      title: 'Collection types',
      items: (types.data ?? [])
        .filter((t) => t.kind === 'collection')
        .map((t) => ({
          key: t.id,
          label: t.displayName,
          icon: <FileText />,
          active: t.apiId === search.type,
          locked: isLocked(t),
          onClick: () => select({ type: t.apiId }),
        })),
    },
    {
      title: 'Single types',
      items: (types.data ?? [])
        .filter((t) => t.kind === 'single')
        .map((t) => ({
          key: t.id,
          label: t.displayName,
          icon: <Box />,
          active: t.apiId === search.type,
          locked: isLocked(t),
          onClick: () => select({ type: t.apiId }),
        })),
    },
    {
      title: 'Components',
      items: (components.data ?? []).map((c) => ({
        key: c.id,
        label: c.displayName,
        meta: c.category,
        icon: <Puzzle />,
        active: c.uid === search.component,
        locked: false,
        onClick: () => select({ component: c.uid }),
      })),
    },
  ];

  return (
    <Page wide>
      <PageHeader
        title="Content-Type Builder"
        description="Model your content. Changes apply immediately; existing entries keep their data."
        actions={
          can('content.types.write') && (
            <>
              <Button size="sm" variant="outline" onClick={() => setCreating('component')}>
                <Puzzle /> New component
              </Button>
              <Button size="sm" onClick={() => setCreating('type')}>
                <Plus /> New content type
              </Button>
            </>
          )
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        <nav
          className="grid gap-4 rounded-lg border bg-card p-2"
          aria-label="Content types and components"
        >
          {groups.map((group) => (
            <div key={group.title}>
              <p className="px-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                {group.title}
              </p>
              {group.items.length === 0 ? (
                <p className="px-2 py-1 text-xs text-muted-foreground">None yet</p>
              ) : (
                <ul>
                  {group.items.map((item) => (
                    <li key={item.key}>
                      <button
                        type="button"
                        onClick={item.onClick}
                        className={cn(
                          'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent [&_svg]:size-3.5 [&_svg]:text-muted-foreground',
                          item.active && 'bg-accent font-medium',
                        )}
                      >
                        {item.icon}
                        <span className="truncate">{item.label}</span>
                        {item.locked && <Lock className="ml-auto" />}
                        {item.meta && !item.locked && (
                          <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                            {item.meta}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </nav>
        <div className="min-w-0">
          {target === null ? (
            <div className="rounded-lg border bg-card">
              <Empty
                icon={<Blocks />}
                title="Select a content type or component"
                description="Or create a new one. Fields can be reordered by dragging."
              />
            </div>
          ) : (
            <DefinitionEditor
              key={target.item?.id ?? target.kind}
              target={target}
              onDeleted={() => select({})}
            />
          )}
        </div>
      </div>
      <SettingsDialog
        open={creating !== null}
        kind={creating ?? 'type'}
        item={null}
        onOpenChange={(open) => !open && setCreating(null)}
        onSaved={(saved) => {
          setCreating(null);
          select('apiId' in saved ? { type: saved.apiId } : { component: saved.uid });
        }}
      />
    </Page>
  );
}

/** Types created in code by a module (e.g. the bridge's product stories) are edited in code. */
function isLocked(type: ContentTypeDto): boolean {
  return type.owner !== null && type.owner !== 'content';
}

function definitionPayload(target: Target, fields: FieldDefinition[]) {
  if (target.kind === 'type' && target.item) {
    const {
      id: _id,
      owner: _owner,
      version: _version,
      createdAt: _c,
      updatedAt: _u,
      ...rest
    } = target.item;
    return { ...rest, fields };
  }
  if (target.kind === 'component' && target.item) {
    const { id: _id, category: _category, createdAt: _c, updatedAt: _u, ...rest } = target.item;
    return { ...rest, fields };
  }
  throw new Error('Nothing to save.');
}

function DefinitionEditor({ target, onDeleted }: { target: Target; onDeleted(): void }) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const { can } = usePermissions();
  const item = target.item as ContentTypeDto | ComponentDto;
  const locked = target.kind === 'type' && isLocked(target.item as ContentTypeDto);
  const editable = can('content.types.write') && !locked;
  const [fields, setFields] = useState<FieldDefinition[]>(item.fields);
  const keys = useListKeys(fields);
  const [editing, setEditing] = useState<{ index: number | null } | null>(null);
  const [settings, setSettings] = useState(false);
  const dirty = JSON.stringify(fields) !== JSON.stringify(item.fields);
  const path =
    target.kind === 'type'
      ? `/admin/content/types/${(item as ContentTypeDto).apiId}`
      : `/admin/content/components/${(item as ComponentDto).uid}`;

  useEffect(() => setFields(item.fields), [item.fields]);

  const save = useMutation({
    mutationFn: () => api.put(path, definitionPayload(target, fields)),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['content'] });
      toast.success('Saved. The API and editors use the new definition now.');
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const remove = useMutation({
    mutationFn: (purge: boolean) => api.delete(path, purge ? { purge: true } : undefined),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['content'] });
      toast.success('Deleted');
      onDeleted();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const type = target.kind === 'type' ? (target.item as ContentTypeDto) : null;

  return (
    <div className="rounded-lg border bg-card">
      <header className="flex flex-wrap items-center gap-3 border-b px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold">{item.displayName}</h2>
            {type && (
              <Badge variant="outline" className="h-5 text-[11px]">
                {type.kind === 'single' ? 'Single type' : 'Collection'}
              </Badge>
            )}
            {type?.options.localized && (
              <Badge variant="outline" className="h-5 text-[11px]">
                Localized
              </Badge>
            )}
            {type?.options.draftAndPublish && (
              <Badge variant="outline" className="h-5 text-[11px]">
                Draft & publish
              </Badge>
            )}
            {type && !type.options.public && (
              <Badge variant="outline" className="h-5 text-[11px]">
                Private API
              </Badge>
            )}
          </div>
          <p className="mt-0.5 font-mono text-xs text-muted-foreground">
            {type
              ? `/api/content/${type.kind === 'single' ? type.apiId : type.pluralApiId}`
              : (item as ComponentDto).uid}
          </p>
        </div>
        {editable && (
          <>
            <Button variant="ghost" size="sm" onClick={() => setSettings(true)}>
              <Settings2 /> Settings
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-8 hover:text-destructive"
              aria-label="Delete"
              onClick={async () => {
                if (
                  await confirm({
                    title: `Delete ${item.displayName}?`,
                    description: type
                      ? 'Entries are kept in the database unless purged. This deletes the definition and its API.'
                      : 'Only components that no type uses can be deleted.',
                    confirmLabel: 'Delete',
                    destructive: true,
                  })
                )
                  remove.mutate(false);
              }}
            >
              <Trash2 />
            </Button>
            <Button size="sm" onClick={() => save.mutate()} disabled={!dirty || save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" />}
              Save
            </Button>
          </>
        )}
      </header>
      {locked && (
        <div className="flex items-center gap-2 border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
          <Lock className="size-3.5" /> Defined in code by the{' '}
          <span className="font-mono">{type?.owner}</span> module; edit it there.
        </div>
      )}
      <div className="p-4">
        {fields.length === 0 ? (
          <Empty
            icon={<FileText />}
            title="No fields yet"
            description="Add a field to start modelling."
          />
        ) : (
          <SortableList
            keys={keys.keys}
            disabled={!editable}
            onMove={(from, to) => {
              keys.move(from, to);
              const next = [...fields];
              const [moved] = next.splice(from, 1);
              if (moved) next.splice(to, 0, moved);
              setFields(next);
            }}
          >
            {(index, handle) => {
              const field = fields[index] as FieldDefinition;
              return (
                <div
                  className="flex items-center gap-2 rounded-md border bg-background px-2 py-1.5"
                  data-field-row={field.name}
                >
                  {handle}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium">
                      {field.label ?? humanize(field.name)}{' '}
                      <span className="font-mono text-xs font-normal text-muted-foreground">
                        {field.name}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    {field.required && (
                      <Badge variant="secondary" className="h-5 text-[10px]">
                        required
                      </Badge>
                    )}
                    {field.private && (
                      <Badge variant="secondary" className="h-5 text-[10px]">
                        private
                      </Badge>
                    )}
                    <Badge variant="outline" className="h-5 font-mono text-[10px]">
                      {field.type}
                    </Badge>
                  </div>
                  {editable && (
                    <>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        aria-label={`Edit ${field.name}`}
                        onClick={() => setEditing({ index })}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7 hover:text-destructive"
                        aria-label={`Remove ${field.name}`}
                        onClick={() => {
                          keys.remove(index);
                          setFields(fields.filter((_, i) => i !== index));
                        }}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </>
                  )}
                </div>
              );
            }}
          </SortableList>
        )}
        {editable && (
          <Button
            variant="outline"
            size="sm"
            className="mt-3 border-dashed"
            onClick={() => setEditing({ index: null })}
          >
            <Plus /> Add field
          </Button>
        )}
        {dirty && (
          <p className="mt-3 text-xs text-muted-foreground">Unsaved changes: save to apply them.</p>
        )}
      </div>
      <FieldDialog
        open={editing !== null}
        field={editing?.index === null || editing === null ? null : (fields[editing.index] ?? null)}
        existing={fields.map((f) => f.name)}
        nested={target.kind === 'component'}
        onOpenChange={(open) => !open && setEditing(null)}
        onSave={(field) => {
          if (editing?.index === null || editing === null) {
            keys.insert(fields.length);
            setFields([...fields, field]);
          } else setFields(fields.map((f, i) => (i === editing.index ? field : f)));
          setEditing(null);
        }}
      />
      <SettingsDialog
        open={settings}
        kind={target.kind}
        item={target.item}
        onOpenChange={setSettings}
        onSaved={() => setSettings(false)}
      />
    </div>
  );
}

const FIELD_TYPE_ICONS: Record<string, LucideIcon> = {
  text: Type,
  richtext: Pilcrow,
  number: Hash,
  boolean: ToggleLeft,
  date: CalendarDays,
  enumeration: ListChecks,
  json: Braces,
  media: ImageIcon,
  relation: Link2,
  component: Box,
  dynamiczone: LayoutList,
  'product-picker': Package,
};

/** Plugin field types without a known icon get the puzzle piece. */
function FieldTypeIcon({ type }: { type: string }) {
  const Icon = FIELD_TYPE_ICONS[type] ?? Puzzle;
  return <Icon className="size-3.5" />;
}

const COMMON_KEYS = new Set(['name', 'type', 'label', 'description', 'required', 'private']);
/** Options rendered with dedicated pickers instead of the generic schema form. */
const CUSTOM_OPTION_KEYS = new Set(['target', 'component', 'components', 'values', 'default']);

function FieldDialog(props: {
  open: boolean;
  field: FieldDefinition | null;
  existing: string[];
  nested: boolean;
  onOpenChange(open: boolean): void;
  onSave(field: FieldDefinition): void;
}) {
  const fieldTypes = useQuery(fieldTypesQuery);
  const types = useQuery(contentTypesQuery);
  const components = useQuery(componentsQuery);
  const editors = useFieldTypeEditors();
  const [field, setField] = useState<FieldDefinition | null>(props.field);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (props.open) {
      setField(props.field);
      setError(null);
    }
  }, [props.open, props.field]);

  const info = fieldTypes.data?.find((t) => t.type === field?.type);
  const available = (fieldTypes.data ?? []).filter((t) => !(props.nested && t.topLevelOnly));
  const set = (key: string, value: unknown) =>
    setField((current) => {
      if (current === null) return current;
      const next: FieldDefinition = { ...current };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });

  const submit = () => {
    if (field === null) return;
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(field.name))
      return setError('Field names start with a letter and contain letters, digits or "_".');
    if (field.name !== props.field?.name && props.existing.includes(field.name))
      return setError(`A field named “${field.name}” already exists.`);
    if (field.type === 'relation' && !field.target)
      return setError('Choose the content type this relation points to.');
    if (field.type === 'component' && !field.component) return setError('Choose a component.');
    if (
      field.type === 'dynamiczone' &&
      !(Array.isArray(field.components) && field.components.length > 0)
    )
      return setError('Allow at least one component.');
    if (field.type === 'enumeration' && !(Array.isArray(field.values) && field.values.length > 0))
      return setError('Add at least one value.');
    props.onSave(field);
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="flex max-h-[85svh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {props.field
              ? `Edit ${props.field.name}`
              : field
                ? `New ${info?.label ?? field.type} field`
                : 'Add a field'}
          </DialogTitle>
          <DialogDescription>
            {field === null
              ? 'Choose a field type. Types from plugins appear here automatically.'
              : info?.description}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {field === null ? (
            <ul className="grid gap-2 sm:grid-cols-2">
              {available.map((type: FieldTypeInfo) => (
                <li key={type.type}>
                  <button
                    type="button"
                    onClick={() => setField({ name: '', type: type.type })}
                    className="flex w-full items-start gap-3 rounded-md border p-3 text-left hover:border-primary/50 hover:bg-accent/50"
                    data-field-type={type.type}
                  >
                    <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded bg-primary/10 text-primary">
                      <FieldTypeIcon type={type.type} />
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 text-[13px] font-medium">
                        {type.label}
                        {type.owner !== 'content' && (
                          <Badge variant="secondary" className="h-4 px-1 text-[10px]">
                            {type.owner}
                          </Badge>
                        )}
                      </span>
                      <span className="line-clamp-2 text-xs text-muted-foreground">
                        {type.description}
                      </span>
                      {![
                        'text',
                        'richtext',
                        'number',
                        'boolean',
                        'date',
                        'enumeration',
                        'json',
                        'media',
                        'relation',
                        'component',
                        'dynamiczone',
                      ].includes(type.type) &&
                        !editors.has(type.type) && (
                          <span className="text-[10px] text-muted-foreground">
                            No editor UI installed: edited as JSON
                          </span>
                        )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="grid gap-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Name" required description="API key. Letters, digits and _.">
                  {(id) => (
                    <Input
                      id={id}
                      value={field.name}
                      autoFocus
                      onChange={(e) => set('name', e.target.value.replace(/[^A-Za-z0-9_]/g, ''))}
                      className="font-mono text-[13px]"
                    />
                  )}
                </Field>
                <Field label="Label" description="Shown to editors.">
                  {(id) => (
                    <Input
                      id={id}
                      value={field.label ?? ''}
                      placeholder={field.name ? humanize(field.name) : undefined}
                      onChange={(e) => set('label', e.target.value || undefined)}
                    />
                  )}
                </Field>
              </div>
              <Field label="Help text">
                {(id) => (
                  <Input
                    id={id}
                    value={field.description ?? ''}
                    onChange={(e) => set('description', e.target.value || undefined)}
                  />
                )}
              </Field>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-[13px]">
                  Required
                  <Switch
                    checked={field.required === true}
                    onCheckedChange={(v) => set('required', v || undefined)}
                  />
                </label>
                <label className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-[13px]">
                  Private (hidden from public API)
                  <Switch
                    checked={field.private === true}
                    onCheckedChange={(v) => set('private', v || undefined)}
                  />
                </label>
              </div>
              {field.type === 'relation' && (
                <Field label="Points to" required>
                  {(id) => (
                    <Select
                      value={typeof field.target === 'string' ? field.target : undefined}
                      onValueChange={(value) => set('target', value)}
                    >
                      <SelectTrigger id={id} className="w-full">
                        <SelectValue placeholder="Choose a content type" />
                      </SelectTrigger>
                      <SelectContent>
                        {types.data
                          ?.filter((t) => t.kind === 'collection')
                          .map((t) => (
                            <SelectItem key={t.apiId} value={t.apiId}>
                              {t.displayName}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  )}
                </Field>
              )}
              {field.type === 'component' && (
                <Field label="Component" required>
                  {(id) => (
                    <Select
                      value={typeof field.component === 'string' ? field.component : undefined}
                      onValueChange={(value) => set('component', value)}
                    >
                      <SelectTrigger id={id} className="w-full">
                        <SelectValue placeholder="Choose a component" />
                      </SelectTrigger>
                      <SelectContent>
                        {components.data?.map((c) => (
                          <SelectItem key={c.uid} value={c.uid}>
                            {c.displayName}{' '}
                            <span className="font-mono text-xs text-muted-foreground">{c.uid}</span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </Field>
              )}
              {field.type === 'dynamiczone' && (
                <div className="grid gap-1.5">
                  <Label className="text-xs font-medium">
                    Allowed blocks<span className="text-destructive">*</span>
                  </Label>
                  <div className="flex flex-wrap gap-3 rounded-md border px-3 py-2">
                    {components.data?.length === 0 && (
                      <span className="text-xs text-muted-foreground">
                        Create a component first.
                      </span>
                    )}
                    {components.data?.map((c) => {
                      const selected = Array.isArray(field.components)
                        ? (field.components as string[])
                        : [];
                      return (
                        <label key={c.uid} className="flex items-center gap-1.5 text-[13px]">
                          <Checkbox
                            checked={selected.includes(c.uid)}
                            onCheckedChange={(checked) =>
                              set(
                                'components',
                                checked
                                  ? [...selected, c.uid]
                                  : selected.filter((uid) => uid !== c.uid),
                              )
                            }
                          />
                          {c.displayName}
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
              {field.type === 'enumeration' && (
                <Field label="Values" required description="One per line.">
                  {(id) => (
                    <Textarea
                      id={id}
                      rows={4}
                      defaultValue={
                        Array.isArray(field.values) ? (field.values as string[]).join('\n') : ''
                      }
                      onChange={(e) =>
                        set('values', [
                          ...new Set(
                            e.target.value
                              .split('\n')
                              .map((v) => v.trim())
                              .filter(Boolean),
                          ),
                        ])
                      }
                    />
                  )}
                </Field>
              )}
              {info && (
                <OptionsForm
                  schema={info.optionsSchema as OptionSchema}
                  values={field}
                  onChange={set}
                  skip={new Set([...COMMON_KEYS, ...CUSTOM_OPTION_KEYS])}
                />
              )}
              {error && (
                <p className="text-xs text-destructive" role="alert">
                  {error}
                </p>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          {field !== null && props.field === null && (
            <Button variant="ghost" className="mr-auto" onClick={() => setField(null)}>
              Back
            </Button>
          )}
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            Cancel
          </Button>
          {field !== null && (
            <Button onClick={submit}>{props.field ? 'Update field' : 'Add field'}</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SettingsDialog(props: {
  open: boolean;
  kind: 'type' | 'component';
  item: ContentTypeDto | ComponentDto | null;
  onOpenChange(open: boolean): void;
  onSaved(saved: ContentTypeDto | ComponentDto): void;
}) {
  const client = useQueryClient();
  const isType = props.kind === 'type';
  const type = isType ? (props.item as ContentTypeDto | null) : null;
  const component = !isType ? (props.item as ComponentDto | null) : null;
  const [form, setForm] = useState(() => initialSettings(props.item, isType));
  const [touched, setTouched] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (props.open) {
      setForm(initialSettings(props.item, isType));
      setTouched(props.item !== null);
      setErrors({});
    }
  }, [props.open, props.item, isType]);

  const save = useMutation({
    mutationFn: async () => {
      if (isType) {
        const body = {
          apiId: form.apiId,
          pluralApiId: form.kind === 'collection' ? form.pluralApiId || undefined : undefined,
          kind: form.kind,
          displayName: form.displayName,
          description: form.description || null,
          options: {
            draftAndPublish: form.draftAndPublish,
            localized: form.localized,
            public: form.public,
          },
          fields: type?.fields ?? [{ name: 'title', type: 'text', required: true }],
        };
        return type
          ? api.put<ContentTypeDto>(`/admin/content/types/${type.apiId}`, body)
          : api.post<ContentTypeDto>('/admin/content/types', body);
      }
      const body = {
        uid: `${form.category}.${form.apiId}`,
        displayName: form.displayName,
        description: form.description || null,
        fields: component?.fields ?? [{ name: 'title', type: 'text' }],
      };
      return component
        ? api.put<ComponentDto>(`/admin/content/components/${component.uid}`, body)
        : api.post<ComponentDto>('/admin/content/components', body);
    },
    onSuccess: (saved) => {
      void client.invalidateQueries({ queryKey: ['content'] });
      toast.success(props.item ? 'Settings saved' : `${saved.displayName} created`);
      props.onSaved(saved);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.issues.length > 0) setErrors(error.fieldErrors());
      else toast.error(errorMessage(error));
    },
  });

  const onName = (displayName: string) => {
    const slug = slugify(displayName);
    setForm((current) => ({
      ...current,
      displayName,
      ...(touched ? {} : { apiId: slug, pluralApiId: slug ? `${slug}s` : '' }),
    }));
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {props.item
              ? `${props.item.displayName} settings`
              : isType
                ? 'New content type'
                : 'New component'}
          </DialogTitle>
          <DialogDescription>
            {isType
              ? 'A content type gets its own REST API at /api/content/…'
              : 'Components are reusable field groups for types and dynamic zones.'}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field label="Display name" error={errors.displayName} required>
            {(id) => (
              <Input
                id={id}
                value={form.displayName}
                autoFocus
                onChange={(e) => onName(e.target.value)}
              />
            )}
          </Field>
          {isType ? (
            <>
              {props.item === null && (
                <RadioGroup
                  value={form.kind}
                  onValueChange={(kind) =>
                    setForm({ ...form, kind: kind as 'collection' | 'single' })
                  }
                  className="grid grid-cols-2 gap-2"
                >
                  {(
                    [
                      ['collection', 'Collection', 'Many entries: articles, authors'],
                      ['single', 'Single type', 'One entry: home page, settings'],
                    ] as const
                  ).map(([value, label, hint]) => (
                    <label
                      key={value}
                      className="flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-[13px] has-[[data-state=checked]]:border-primary"
                    >
                      <RadioGroupItem value={value} className="mt-0.5" />
                      <span>
                        {label}
                        <span className="block text-xs text-muted-foreground">{hint}</span>
                      </span>
                    </label>
                  ))}
                </RadioGroup>
              )}
              <div className="grid grid-cols-2 gap-3">
                <Field
                  label="API ID"
                  error={errors.apiId}
                  description={props.item ? 'Cannot be changed.' : 'Singular, kebab-case.'}
                >
                  {(id) => (
                    <Input
                      id={id}
                      value={form.apiId}
                      disabled={props.item !== null}
                      onChange={(e) => {
                        setTouched(true);
                        setForm({ ...form, apiId: e.target.value });
                      }}
                      className="font-mono text-[13px]"
                    />
                  )}
                </Field>
                {form.kind === 'collection' && (
                  <Field
                    label="Plural API ID"
                    error={errors.pluralApiId}
                    description="Used in the route."
                  >
                    {(id) => (
                      <Input
                        id={id}
                        value={form.pluralApiId}
                        onChange={(e) => {
                          setTouched(true);
                          setForm({ ...form, pluralApiId: e.target.value });
                        }}
                        className="font-mono text-[13px]"
                      />
                    )}
                  </Field>
                )}
              </div>
              <div className="grid gap-2">
                {(
                  [
                    ['draftAndPublish', 'Draft & publish', 'Edits stay private until published.'],
                    ['localized', 'Localization', 'One version per configured locale.'],
                    ['public', 'Public API', 'Published entries are readable without a token.'],
                  ] as const
                ).map(([key, label, hint]) => (
                  <label
                    key={key}
                    className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-[13px]"
                  >
                    <span>
                      {label}
                      <span className="block text-xs text-muted-foreground">{hint}</span>
                    </span>
                    <Switch
                      checked={form[key]}
                      onCheckedChange={(checked) => setForm({ ...form, [key]: checked })}
                    />
                  </label>
                ))}
              </div>
            </>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <Field
                label="Category"
                error={errors.uid}
                description="Groups components, e.g. blocks."
              >
                {(id) => (
                  <Input
                    id={id}
                    value={form.category}
                    disabled={props.item !== null}
                    onChange={(e) => setForm({ ...form, category: slugify(e.target.value) })}
                    className="font-mono text-[13px]"
                  />
                )}
              </Field>
              <Field
                label="Name"
                error={errors.uid}
                description={`uid: ${form.category}.${form.apiId || '…'}`}
              >
                {(id) => (
                  <Input
                    id={id}
                    value={form.apiId}
                    disabled={props.item !== null}
                    onChange={(e) => {
                      setTouched(true);
                      setForm({ ...form, apiId: e.target.value });
                    }}
                    className="font-mono text-[13px]"
                  />
                )}
              </Field>
            </div>
          )}
          <Field label="Description" error={errors.description}>
            {(id) => (
              <Textarea
                id={id}
                rows={2}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            )}
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => save.mutate()}
            disabled={save.isPending || !form.displayName.trim() || !form.apiId}
          >
            {save.isPending && <Loader2 className="animate-spin" />}
            {props.item ? 'Save settings' : 'Create'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function initialSettings(item: ContentTypeDto | ComponentDto | null, isType: boolean) {
  const type = isType ? (item as ContentTypeDto | null) : null;
  const component = isType ? null : (item as ComponentDto | null);
  return {
    displayName: item?.displayName ?? '',
    description: item?.description ?? '',
    apiId: type?.apiId ?? component?.uid.split('.')[1] ?? '',
    pluralApiId: type?.pluralApiId ?? '',
    kind: type?.kind ?? ('collection' as 'collection' | 'single'),
    category: component?.category ?? 'blocks',
    draftAndPublish: type?.options.draftAndPublish ?? true,
    localized: type?.options.localized ?? false,
    public: type?.options.public ?? true,
  };
}
