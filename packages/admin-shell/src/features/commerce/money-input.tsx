import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { minorUnits, moneyInput, parseMoney } from '@/lib/format';
import { cn } from '@/lib/utils';

/** Edits an integer minor-unit amount as a decimal (`1500.00`), with the currency as a suffix. */
export function MoneyInput(props: {
  id?: string;
  currency: string;
  value: number | null;
  onChange(value: number | null): void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}) {
  const [text, setText] = useState(moneyInput(props.value, props.currency));
  // Follow outside changes (reset, another currency) without clobbering what the user is typing.
  const [synced, setSynced] = useState({ value: props.value, currency: props.currency });
  if (synced.value !== props.value || synced.currency !== props.currency) {
    setSynced({ value: props.value, currency: props.currency });
    if (parseMoney(text, props.currency) !== props.value)
      setText(moneyInput(props.value, props.currency));
  }
  return (
    <div className={cn('relative', props.className)}>
      <Input
        id={props.id}
        inputMode="decimal"
        value={text}
        disabled={props.disabled}
        placeholder={props.placeholder ?? (0).toFixed(minorUnits(props.currency))}
        onChange={(event) => {
          setText(event.target.value);
          props.onChange(parseMoney(event.target.value, props.currency));
        }}
        onBlur={() => setText(moneyInput(props.value, props.currency))}
        className="pr-12 tabular-nums"
      />
      <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-muted-foreground">
        {props.currency}
      </span>
    </div>
  );
}
