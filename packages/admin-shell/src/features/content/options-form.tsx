import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { humanize } from '@/lib/format';

/** The subset of JSON Schema that field type option schemas use. */
export interface OptionSchema {
  type?: string | string[];
  enum?: unknown[];
  items?: OptionSchema;
  default?: unknown;
  minimum?: number;
  maximum?: number;
  description?: string;
  properties?: Record<string, OptionSchema>;
  required?: string[];
}

/**
 * Renders a form from a field type's options JSON Schema (`GET /admin/content/field-types`), so
 * plugin field types (e.g. the Product Picker) get a working options UI without builder changes.
 */
export function OptionsForm(props: {
  schema: OptionSchema;
  values: Record<string, unknown>;
  onChange(name: string, value: unknown): void;
  skip?: ReadonlySet<string>;
  errors?: Record<string, string>;
}) {
  const entries = Object.entries(props.schema.properties ?? {}).filter(
    ([name]) => !props.skip?.has(name),
  );
  if (entries.length === 0) return null;
  const required = new Set(props.schema.required ?? []);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {entries.map(([name, schema]) => (
        <OptionInput
          key={name}
          name={name}
          schema={schema}
          value={props.values[name]}
          onChange={(value) => props.onChange(name, value)}
          required={required.has(name)}
          error={props.errors?.[name]}
        />
      ))}
    </div>
  );
}

function OptionInput(props: {
  name: string;
  schema: OptionSchema;
  value: unknown;
  onChange(value: unknown): void;
  required: boolean;
  error?: string;
}) {
  const { schema, name } = props;
  const id = `option-${name}`;
  const label = (
    <Label htmlFor={id} className="text-xs font-medium">
      {humanize(name)}
      {props.required && <span className="text-destructive">*</span>}
    </Label>
  );
  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== 'null') : schema.type;
  const placeholder =
    schema.default === undefined ? undefined : `Default: ${String(schema.default)}`;
  let control: React.ReactNode;

  if (type === 'boolean') {
    return (
      <label
        htmlFor={id}
        className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-[13px]"
      >
        {humanize(name)}
        <Switch
          id={id}
          checked={props.value === true}
          onCheckedChange={(checked) => props.onChange(checked ? true : undefined)}
        />
      </label>
    );
  }
  if (type === 'string' && schema.enum) {
    control = (
      <Select
        value={typeof props.value === 'string' ? props.value : '__default'}
        onValueChange={(value) => props.onChange(value === '__default' ? undefined : value)}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__default">
            {schema.default !== undefined ? `Default (${String(schema.default)})` : 'None'}
          </SelectItem>
          {schema.enum.map((option) => (
            <SelectItem key={String(option)} value={String(option)}>
              {String(option)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  } else if (type === 'integer' || type === 'number') {
    control = (
      <Input
        id={id}
        type="number"
        step={type === 'integer' ? 1 : 'any'}
        value={typeof props.value === 'number' ? props.value : ''}
        placeholder={placeholder}
        onChange={(event) =>
          props.onChange(event.target.value === '' ? undefined : Number(event.target.value))
        }
      />
    );
  } else if (type === 'array' && schema.items?.enum) {
    const selected = new Set(Array.isArray(props.value) ? (props.value as string[]) : []);
    control = (
      <div className="flex flex-wrap gap-3 rounded-md border px-3 py-2">
        {schema.items.enum.map((option) => (
          <label key={String(option)} className="flex items-center gap-1.5 text-[13px]">
            <Checkbox
              checked={selected.has(String(option))}
              onCheckedChange={(checked) => {
                const next = new Set(selected);
                if (checked) next.add(String(option));
                else next.delete(String(option));
                props.onChange(next.size === 0 ? undefined : [...next]);
              }}
            />
            {String(option)}
          </label>
        ))}
      </div>
    );
  } else if (type === 'array') {
    control = (
      <Textarea
        id={id}
        rows={4}
        placeholder="One value per line"
        value={Array.isArray(props.value) ? (props.value as string[]).join('\n') : ''}
        onChange={(event) => {
          const lines = event.target.value.split('\n').map((line) => line.trim());
          props.onChange(
            lines.every((line) => line === '') ? undefined : event.target.value.split('\n'),
          );
        }}
        onBlur={(event) => {
          const lines = event.target.value
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean);
          props.onChange(lines.length === 0 ? undefined : [...new Set(lines)]);
        }}
      />
    );
  } else {
    control = (
      <Input
        id={id}
        value={typeof props.value === 'string' ? props.value : ''}
        placeholder={placeholder}
        onChange={(event) =>
          props.onChange(event.target.value === '' ? undefined : event.target.value)
        }
      />
    );
  }
  return (
    <div className={`grid gap-1.5 ${type === 'array' ? 'sm:col-span-2' : ''}`}>
      {label}
      {control}
      {props.error && <p className="text-xs text-destructive">{props.error}</p>}
    </div>
  );
}
