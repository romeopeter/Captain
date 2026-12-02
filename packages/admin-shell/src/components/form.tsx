import { Search } from 'lucide-react';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

/** Label + control + help text + inline error. The control receives the generated id. */
export function Field(props: {
  label: ReactNode;
  error?: string;
  description?: ReactNode;
  required?: boolean;
  className?: string;
  aside?: ReactNode;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={cn('grid gap-1.5', props.className)}>
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id} className="text-xs font-medium">
          {props.label}
          {props.required && <span className="text-destructive">*</span>}
        </Label>
        {props.aside}
      </div>
      {props.children(id)}
      {props.error ? (
        <p className="text-xs text-destructive" role="alert">
          {props.error}
        </p>
      ) : (
        props.description && <p className="text-xs text-muted-foreground">{props.description}</p>
      )}
    </div>
  );
}

/** A search box that reports its value after the user pauses typing. */
export function SearchInput(props: {
  value: string | undefined;
  onChange(value: string): void;
  placeholder?: string;
  className?: string;
}) {
  const [draft, setDraft] = useState(props.value ?? '');
  useEffect(() => setDraft(props.value ?? ''), [props.value]);
  useEffect(() => {
    if (draft === (props.value ?? '')) return;
    const timer = setTimeout(() => props.onChange(draft), 300);
    return () => clearTimeout(timer);
  }, [draft, props]);
  return (
    <div className={cn('relative', props.className)}>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        placeholder={props.placeholder ?? 'Search…'}
        className="h-8 w-full pl-8 text-[13px]"
        aria-label={props.placeholder ?? 'Search'}
      />
    </div>
  );
}
