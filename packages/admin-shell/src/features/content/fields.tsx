import { useQueries, useQuery } from '@tanstack/react-query';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ImagePlus,
  Link2,
  Plus,
  Puzzle,
  Trash2,
  X,
} from 'lucide-react';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  MediaIcon,
  type MediaKind,
  MediaPickerDialog,
  mediaItemQuery,
  thumbnailUrl,
} from '@/features/media/media';
import { api } from '@/lib/api';
import { humanize } from '@/lib/format';
import type {
  ComponentDto,
  ContentTypeDto,
  EntryDto,
  EntryList,
  FieldDefinition,
} from '@/lib/types';
import { cn } from '@/lib/utils';
import { type FieldEditorProps, useFieldTypeEditors } from '@/slots/registry';
import { contentTypesQuery, entryRoute, entryTitle } from './queries';
import { RichTextEditor } from './rich-text';
import { moveItem, SortableList, useListKeys } from './sortable';

interface EditorEnvironment {
  components: ReadonlyMap<string, ComponentDto>;
  locale: string | null;
  disabled: boolean;
}

const Environment = createContext<EditorEnvironment>({
  components: new Map(),
  locale: null,
  disabled: false,
});

export function FieldEnvironment(props: EditorEnvironment & { children: ReactNode }) {
  const { children, ...value } = props;
  return <Environment.Provider value={value}>{children}</Environment.Provider>;
}

type Values = Record<string, unknown>;

/** Errors for one field: its own path and any nested path below it (`blocks.0.heading`). */
function errorFor(errors: Record<string, string>, path: string): string | undefined {
  if (errors[path] !== undefined) return errors[path];
  const nested = Object.entries(errors).find(([key]) => key.startsWith(`${path}.`));
  return nested === undefined ? undefined : `${nested[0].slice(path.length + 1)}: ${nested[1]}`;
}

/** Renders a list of field definitions (a content type, a component, a block). */
export function FieldsForm(props: {
  fields: readonly FieldDefinition[];
  values: Values;
  onChange(name: string, value: unknown): void;
  errors: Record<string, string>;
  path?: string;
  compact?: boolean;
}) {
  return (
    <div className={cn('grid', props.compact ? 'gap-3' : 'gap-5')}>
      {props.fields.map((field) => {
        const path = props.path ? `${props.path}.${field.name}` : field.name;
        return (
          <FieldRow
            key={field.name}
            field={field}
            value={props.values[field.name] ?? null}
            onChange={(value) => props.onChange(field.name, value)}
            error={errorFor(props.errors, path)}
            errors={props.errors}
            path={path}
          />
        );
      })}
    </div>
  );
}

function FieldRow(props: {
  field: FieldDefinition;
  value: unknown;
  onChange(value: unknown): void;
  error?: string;
  errors: Record<string, string>;
  path: string;
}) {
  const { field } = props;
  const id = `field-${props.path.replace(/\./g, '-')}`;
  const inline = field.type === 'boolean';
  return (
    <div
      className={cn(
        'grid gap-1.5',
        inline && 'flex items-center justify-between gap-4 rounded-md border px-3 py-2',
      )}
      data-field={props.path}
    >
      <div className="flex items-baseline justify-between gap-2">
        <Label htmlFor={id} className="text-xs font-medium">
          {field.label ?? humanize(field.name)}
          {field.required && <span className="text-destructive">*</span>}
        </Label>
        {!inline && (
          <span className="font-mono text-[10px] text-muted-foreground/70">
            {field.type}
            {field.private ? ' · private' : ''}
          </span>
        )}
      </div>
      <FieldInput
        id={id}
        field={field}
        value={props.value}
        onChange={props.onChange}
        error={props.error}
        errors={props.errors}
        path={props.path}
      />
      {props.error ? (
        <p className="text-xs text-destructive" role="alert">
          {props.error}
        </p>
      ) : (
        field.description &&
        !inline && <p className="text-xs text-muted-foreground">{field.description}</p>
      )}
    </div>
  );
}

const str = (value: unknown) => (typeof value === 'string' ? value : '');

function FieldInput(props: {
  id: string;
  field: FieldDefinition;
  value: unknown;
  onChange(value: unknown): void;
  error?: string;
  errors: Record<string, string>;
  path: string;
}) {
  const { field, value, onChange } = props;
  const env = useContext(Environment);
  const plugins = useFieldTypeEditors();
  const invalid = props.error !== undefined || undefined;
  const disabled = env.disabled;

  switch (field.type) {
    case 'text': {
      const common = {
        id: props.id,
        value: str(value),
        disabled,
        'aria-invalid': invalid,
        maxLength: typeof field.maxLength === 'number' ? field.maxLength : undefined,
        onChange: (event: { target: { value: string } }) =>
          onChange(event.target.value === '' ? null : event.target.value),
      };
      return field.multiline ? (
        <Textarea {...common} rows={4} />
      ) : (
        <Input
          {...common}
          type={field.format === 'email' ? 'email' : field.format === 'url' ? 'url' : 'text'}
          className={field.format === 'slug' ? 'font-mono text-[13px]' : undefined}
        />
      );
    }
    case 'richtext':
      return (
        <RichTextEditor
          id={props.id}
          value={value}
          format={field.format === 'json' ? 'json' : 'html'}
          onChange={onChange}
          disabled={disabled}
          invalid={invalid}
        />
      );
    case 'number':
      return (
        <Input
          id={props.id}
          type="number"
          step={field.integer ? 1 : 'any'}
          min={typeof field.min === 'number' ? field.min : undefined}
          max={typeof field.max === 'number' ? field.max : undefined}
          value={typeof value === 'number' ? value : ''}
          disabled={disabled}
          aria-invalid={invalid}
          onChange={(event) =>
            onChange(event.target.value === '' ? null : Number(event.target.value))
          }
          className="max-w-48 tabular-nums"
        />
      );
    case 'boolean':
      return (
        <Switch
          id={props.id}
          checked={value === true}
          disabled={disabled}
          onCheckedChange={onChange}
        />
      );
    case 'date':
      return field.mode === 'date' ? (
        <Input
          id={props.id}
          type="date"
          value={str(value)}
          disabled={disabled}
          aria-invalid={invalid}
          onChange={(e) => onChange(e.target.value || null)}
          className="max-w-48"
        />
      ) : (
        <Input
          id={props.id}
          type="datetime-local"
          disabled={disabled}
          aria-invalid={invalid}
          value={typeof value === 'string' ? toLocalInput(value) : ''}
          onChange={(e) => onChange(e.target.value ? new Date(e.target.value).toISOString() : null)}
          className="max-w-60"
        />
      );
    case 'enumeration':
      return (
        <Select
          value={str(value) || '__none'}
          disabled={disabled}
          onValueChange={(next) => onChange(next === '__none' ? null : next)}
        >
          <SelectTrigger id={props.id} className="w-full max-w-72" aria-invalid={invalid}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__none">
              <span className="text-muted-foreground">None</span>
            </SelectItem>
            {(Array.isArray(field.values) ? (field.values as string[]) : []).map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    case 'json':
      return <JsonInput id={props.id} value={value} onChange={onChange} disabled={disabled} />;
    case 'media':
      return <MediaField field={field} value={value} onChange={onChange} disabled={disabled} />;
    case 'relation':
      return <RelationField field={field} value={value} onChange={onChange} disabled={disabled} />;
    case 'component':
      return (
        <ComponentField
          field={field}
          value={value}
          onChange={onChange}
          errors={props.errors}
          path={props.path}
        />
      );
    case 'dynamiczone':
      return (
        <DynamicZoneField
          field={field}
          value={value}
          onChange={onChange}
          errors={props.errors}
          path={props.path}
        />
      );
    default: {
      const Plugin = plugins.get(field.type);
      if (Plugin !== undefined) {
        const context: FieldEditorProps = {
          field,
          value,
          onChange,
          disabled,
          error: props.error,
          locale: env.locale,
        };
        return (
          <Plugin
            contribution={{
              slot: 'content.field.types',
              id: field.type,
              label: field.type,
              module: '',
            }}
            context={context}
          />
        );
      }
      return (
        <div className="grid gap-1">
          <JsonInput id={props.id} value={value} onChange={onChange} disabled={disabled} />
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <Puzzle className="size-3" /> No editor is installed for the “{field.type}” field type;
            editing raw JSON.
          </p>
        </div>
      );
    }
  }
}

function toLocalInput(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function JsonInput(props: {
  id: string;
  value: unknown;
  onChange(value: unknown): void;
  disabled?: boolean;
}) {
  const [text, setText] = useState(() =>
    props.value === null || props.value === undefined ? '' : JSON.stringify(props.value, null, 2),
  );
  const [invalid, setInvalid] = useState(false);
  return (
    <div className="grid gap-1">
      <Textarea
        id={props.id}
        value={text}
        disabled={props.disabled}
        rows={Math.min(14, Math.max(3, text.split('\n').length))}
        className="font-mono text-xs"
        aria-invalid={invalid || undefined}
        spellCheck={false}
        onChange={(event) => {
          setText(event.target.value);
          if (event.target.value.trim() === '') {
            setInvalid(false);
            props.onChange(null);
            return;
          }
          try {
            props.onChange(JSON.parse(event.target.value));
            setInvalid(false);
          } catch {
            setInvalid(true);
          }
        }}
      />
      {invalid && (
        <p className="text-xs text-destructive">
          Not valid JSON yet; the last valid value is kept.
        </p>
      )}
    </div>
  );
}

const ids = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string')
    : typeof value === 'string'
      ? [value]
      : [];

function MediaField(props: {
  field: FieldDefinition;
  value: unknown;
  onChange(value: unknown): void;
  disabled: boolean;
}) {
  const multiple = props.field.multiple === true;
  const selected = ids(props.value);
  const [open, setOpen] = useState(false);
  const items = useQueries({
    queries: selected.map((id) => ({ ...mediaItemQuery(id), staleTime: 5 * 60_000 })),
  });
  const kinds = Array.isArray(props.field.allowedTypes)
    ? (props.field.allowedTypes as MediaKind[])
    : undefined;
  const set = (next: string[]) =>
    props.onChange(multiple ? (next.length === 0 ? null : next) : (next[0] ?? null));
  return (
    <div className="grid gap-2">
      {selected.length > 0 && (
        <ul
          className={cn(
            'grid gap-2',
            multiple ? 'grid-cols-3 sm:grid-cols-5' : 'max-w-40 grid-cols-1',
          )}
        >
          {selected.map((id, index) => {
            const media = items[index]?.data;
            const thumb = media ? thumbnailUrl(media, 160) : null;
            return (
              <li
                key={id}
                className="group relative aspect-square overflow-hidden rounded-md border bg-muted"
              >
                {thumb ? (
                  <img src={thumb} alt={media?.alt ?? ''} className="size-full object-cover" />
                ) : (
                  <div className="flex size-full flex-col items-center justify-center gap-1 p-1 text-center">
                    <MediaIcon
                      mimeType={media?.mimeType ?? ''}
                      className="size-6 text-muted-foreground"
                    />
                    <span className="line-clamp-2 text-[10px] text-muted-foreground">
                      {media?.filename ?? (items[index]?.isError ? 'Missing file' : '…')}
                    </span>
                  </div>
                )}
                {!props.disabled && (
                  <button
                    type="button"
                    aria-label="Remove file"
                    onClick={() => set(selected.filter((other) => other !== id))}
                    className="absolute top-1 right-1 hidden rounded-full bg-background/90 p-0.5 shadow group-hover:block"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!props.disabled && (multiple || selected.length === 0) && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={() => setOpen(true)}
        >
          <ImagePlus /> {selected.length === 0 ? 'Choose from library' : 'Add more'}
        </Button>
      )}
      {!props.disabled && !multiple && selected.length > 0 && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="w-fit"
          onClick={() => setOpen(true)}
        >
          Replace
        </Button>
      )}
      <MediaPickerDialog
        open={open}
        onOpenChange={setOpen}
        multiple={multiple}
        kinds={kinds}
        onSelect={(picked) =>
          set(
            multiple
              ? [...new Set([...selected, ...picked.map((m) => m.id)])]
              : picked.map((m) => m.id),
          )
        }
      />
    </div>
  );
}

function RelationField(props: {
  field: FieldDefinition;
  value: unknown;
  onChange(value: unknown): void;
  disabled: boolean;
}) {
  const multiple = props.field.multiple === true;
  const env = useContext(Environment);
  const types = useQuery(contentTypesQuery);
  const target = types.data?.find((type) => type.apiId === props.field.target);
  const selected = ids(props.value);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const segment = target ? entryRoute(target) : '';
  const results = useQuery({
    queryKey: ['content', 'relation-search', segment, search, env.locale],
    queryFn: () =>
      api.get<EntryList>(`/api/content/${segment}`, {
        status: 'draft',
        q: search || undefined,
        pageSize: 10,
        sort: 'updatedAt:desc',
        locale: target?.options.localized ? (env.locale ?? undefined) : undefined,
      }),
    enabled: open && target !== undefined,
  });
  const details = useQueries({
    queries: selected.map((id) => ({
      queryKey: ['content', 'relation-item', segment, id],
      queryFn: async () =>
        (await api.get<{ data: EntryDto }>(`/api/content/${segment}/${id}`, { status: 'draft' }))
          .data,
      enabled: target !== undefined,
      staleTime: 60_000,
      retry: false,
    })),
  });
  if (target === undefined)
    return (
      <p className="text-xs text-muted-foreground">
        Target type “{String(props.field.target)}” is not available.
      </p>
    );
  const set = (next: string[]) =>
    props.onChange(multiple ? (next.length === 0 ? null : next) : (next[0] ?? null));
  const toggle = (id: string) => {
    if (selected.includes(id)) set(selected.filter((other) => other !== id));
    else set(multiple ? [...selected, id] : [id]);
    if (!multiple) setOpen(false);
  };
  return (
    <div className="grid gap-2">
      {selected.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {selected.map((id, index) => (
            <li key={id}>
              <Badge variant="secondary" className="h-6 gap-1 pr-1 font-normal">
                <Link2 className="size-3" />
                {details[index]?.data
                  ? entryTitle(details[index].data, target.fields)
                  : details[index]?.isError
                    ? 'Missing entry'
                    : '…'}
                {!props.disabled && (
                  <button
                    type="button"
                    aria-label="Remove relation"
                    onClick={() => set(selected.filter((other) => other !== id))}
                    className="rounded p-0.5 hover:bg-background"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </Badge>
            </li>
          ))}
        </ul>
      )}
      {!props.disabled && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="w-fit">
              <Plus />{' '}
              {multiple || selected.length === 0
                ? `Link ${target.displayName}`
                : `Change ${target.displayName}`}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-80 p-0" align="start">
            <Command shouldFilter={false}>
              <CommandInput
                placeholder={`Search ${target.displayName}…`}
                value={search}
                onValueChange={setSearch}
              />
              <CommandList>
                <CommandEmpty>
                  {results.isPending ? 'Searching…' : 'No entries found.'}
                </CommandEmpty>
                <CommandGroup>
                  {results.data?.data.map((entry) => (
                    <CommandItem key={entry.id} value={entry.id} onSelect={() => toggle(entry.id)}>
                      <Check
                        className={cn(
                          'size-3.5',
                          selected.includes(entry.id) ? 'opacity-100' : 'opacity-0',
                        )}
                      />
                      <span className="truncate">{entryTitle(entry, target.fields)}</span>
                      <span className="ml-auto text-[10px] text-muted-foreground">
                        {entry.publicationState}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

function ComponentField(props: {
  field: FieldDefinition;
  value: unknown;
  onChange(value: unknown): void;
  errors: Record<string, string>;
  path: string;
}) {
  const env = useContext(Environment);
  const component = env.components.get(String(props.field.component));
  if (component === undefined)
    return (
      <p className="text-xs text-muted-foreground">
        Component “{String(props.field.component)}” is missing.
      </p>
    );
  if (props.field.repeatable) {
    const items = Array.isArray(props.value) ? (props.value as Values[]) : [];
    return (
      <BlockList
        items={items}
        onChange={(next) => props.onChange(next.length === 0 ? null : next)}
        errors={props.errors}
        path={props.path}
        allowed={[component]}
        single
      />
    );
  }
  if (props.value === null || typeof props.value !== 'object') {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-fit"
        disabled={env.disabled}
        onClick={() => props.onChange({})}
      >
        <Plus /> Add {component.displayName}
      </Button>
    );
  }
  const values = props.value as Values;
  return (
    <div className="rounded-md border bg-muted/20">
      <div className="flex items-center justify-between border-b px-3 py-1.5">
        <span className="text-xs font-medium">{component.displayName}</span>
        {!env.disabled && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label={`Remove ${component.displayName}`}
            onClick={() => props.onChange(null)}
          >
            <Trash2 className="size-3.5" />
          </Button>
        )}
      </div>
      <div className="p-3">
        <FieldsForm
          compact
          fields={component.fields}
          values={values}
          errors={props.errors}
          path={props.path}
          onChange={(name, next) => props.onChange({ ...values, [name]: next })}
        />
      </div>
    </div>
  );
}

/** Dynamic zone: an ordered list of blocks, each one of the allowed components. */
function DynamicZoneField(props: {
  field: FieldDefinition;
  value: unknown;
  onChange(value: unknown): void;
  errors: Record<string, string>;
  path: string;
}) {
  const env = useContext(Environment);
  const allowed = (
    Array.isArray(props.field.components) ? (props.field.components as string[]) : []
  )
    .map((uid) => env.components.get(uid))
    .filter((component): component is ComponentDto => component !== undefined);
  const blocks = Array.isArray(props.value) ? (props.value as Values[]) : [];
  return (
    <BlockList
      items={blocks}
      onChange={(next) => props.onChange(next.length === 0 ? null : next)}
      errors={props.errors}
      path={props.path}
      allowed={allowed}
    />
  );
}

function BlockList(props: {
  items: Values[];
  onChange(items: Values[]): void;
  errors: Record<string, string>;
  path: string;
  allowed: ComponentDto[];
  single?: boolean;
}) {
  const env = useContext(Environment);
  const keys = useListKeys(props.items);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const componentOf = (item: Values) =>
    props.single ? props.allowed[0] : props.allowed.find((c) => c.uid === item.__component);

  const add = (component: ComponentDto) => {
    keys.insert(props.items.length);
    props.onChange([...props.items, props.single ? {} : { __component: component.uid }]);
  };
  const remove = (index: number) => {
    keys.remove(index);
    props.onChange(props.items.filter((_, i) => i !== index));
  };
  const duplicate = (index: number) => {
    const { __id: _ignored, ...copy } = props.items[index] as Values;
    keys.insert(index + 1);
    props.onChange([...props.items.slice(0, index + 1), copy, ...props.items.slice(index + 1)]);
  };
  const move = (from: number, to: number) => {
    keys.move(from, to);
    props.onChange(moveItem(props.items, from, to));
  };

  return (
    <div className="grid gap-2">
      {props.items.length > 0 && (
        <SortableList keys={keys.keys} onMove={move} disabled={env.disabled}>
          {(index, handle) => {
            const item = props.items[index] as Values;
            const component = componentOf(item);
            const key = keys.keys[index] as string;
            const isCollapsed = collapsed.has(key);
            const path = `${props.path}.${index}`;
            const hasError = Object.keys(props.errors).some((errorPath) =>
              errorPath.startsWith(`${path}.`),
            );
            return (
              <div
                className={cn('rounded-md border bg-card', hasError && 'border-destructive/60')}
                data-block={component?.uid}
              >
                <div className="flex items-center gap-1 border-b px-1.5 py-1">
                  {handle}
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-medium"
                    onClick={() =>
                      setCollapsed((current) => {
                        const next = new Set(current);
                        if (next.has(key)) next.delete(key);
                        else next.add(key);
                        return next;
                      })
                    }
                    aria-expanded={!isCollapsed}
                  >
                    {isCollapsed ? (
                      <ChevronRight className="size-3.5" />
                    ) : (
                      <ChevronDown className="size-3.5" />
                    )}
                    <span className="truncate">
                      {component?.displayName ?? String(item.__component ?? 'Unknown block')}
                    </span>
                    {component && (
                      <span className="font-mono text-[10px] font-normal text-muted-foreground">
                        {component.uid}
                      </span>
                    )}
                  </button>
                  {!env.disabled && (
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-6"
                        aria-label="Duplicate block"
                        onClick={() => duplicate(index)}
                      >
                        <Copy className="size-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-6 hover:text-destructive"
                        aria-label="Remove block"
                        onClick={() => remove(index)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </>
                  )}
                </div>
                {!isCollapsed && (
                  <div className="p-3">
                    {component ? (
                      <FieldsForm
                        compact
                        fields={component.fields}
                        values={item}
                        errors={props.errors}
                        path={path}
                        onChange={(name, value) =>
                          props.onChange(
                            props.items.map((other, i) =>
                              i === index ? { ...other, [name]: value } : other,
                            ),
                          )
                        }
                      />
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        This block type is no longer allowed here; remove it or restore the
                        component.
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          }}
        </SortableList>
      )}
      {!env.disabled &&
        (props.single ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-fit"
            onClick={() => add(props.allowed[0] as ComponentDto)}
          >
            <Plus /> Add {props.allowed[0]?.displayName}
          </Button>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-fit border-dashed"
                disabled={props.allowed.length === 0}
              >
                <Plus /> Add block
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuLabel className="text-xs text-muted-foreground">
                Blocks
              </DropdownMenuLabel>
              {props.allowed.map((component) => (
                <DropdownMenuItem key={component.uid} onSelect={() => add(component)}>
                  <Puzzle />
                  <span>{component.displayName}</span>
                  <span className="ml-auto font-mono text-[10px] text-muted-foreground">
                    {component.category}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ))}
    </div>
  );
}

export type { ContentTypeDto };
