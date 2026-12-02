import { Link } from '@tanstack/react-router';
import { ChevronLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function Page({
  children,
  className,
  wide,
}: {
  children: ReactNode;
  className?: string;
  wide?: boolean;
}) {
  return (
    <div
      className={cn(
        'mx-auto w-full px-4 py-5 md:px-6',
        wide ? 'max-w-[1600px]' : 'max-w-6xl',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function PageHeader(props: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { to: string; label: string };
  meta?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        {props.back && (
          <Link
            to={props.back.to}
            className="mb-1.5 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft className="size-3.5" />
            {props.back.label}
          </Link>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="truncate text-lg font-semibold tracking-tight">{props.title}</h1>
          {props.meta}
        </div>
        {props.description && (
          <p className="mt-0.5 text-sm text-muted-foreground">{props.description}</p>
        )}
      </div>
      {props.actions && <div className="flex shrink-0 items-center gap-2">{props.actions}</div>}
    </div>
  );
}

export function Section(props: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('rounded-lg border bg-card', props.className)}>
      {(props.title || props.actions) && (
        <header className="flex items-center justify-between gap-2 border-b px-4 py-2.5">
          <div>
            {props.title && <h2 className="text-sm font-medium">{props.title}</h2>}
            {props.description && (
              <p className="text-xs text-muted-foreground">{props.description}</p>
            )}
          </div>
          {props.actions}
        </header>
      )}
      <div className="p-4">{props.children}</div>
    </section>
  );
}

export function Empty(props: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      {props.icon && (
        <div className="mb-1 text-muted-foreground [&_svg]:size-8 [&_svg]:stroke-[1.5]">
          {props.icon}
        </div>
      )}
      <p className="text-sm font-medium">{props.title}</p>
      {props.description && (
        <p className="max-w-sm text-sm text-muted-foreground">{props.description}</p>
      )}
      {props.action && <div className="mt-2">{props.action}</div>}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div
      role="alert"
      className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm"
    >
      <p className="font-medium text-destructive">Could not load this page</p>
      <p className="mt-0.5 text-muted-foreground">
        {error instanceof Error ? error.message : 'Unknown error.'}
      </p>
      {retry && (
        <button
          type="button"
          onClick={retry}
          className="mt-2 text-xs font-medium underline underline-offset-2"
        >
          Try again
        </button>
      )}
    </div>
  );
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        'pointer-events-none inline-flex h-5 select-none items-center gap-0.5 rounded border bg-muted px-1.5 font-mono text-[10px] font-medium text-muted-foreground',
        className,
      )}
    >
      {children}
    </kbd>
  );
}
