import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate, useNavigate, useSearch } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';
import { Field } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError, api } from '@/lib/api';
import { bootstrap, login } from '@/lib/auth';
import { useSession } from '@/lib/session';

const statusQuery = {
  queryKey: ['auth-status'] as const,
  queryFn: () => api.get<{ bootstrapped: boolean }>('/admin/auth/status'),
};

function AuthCard(props: { title: string; description: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-svh items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center justify-center gap-2">
          <Logo className="size-7" />
          <span className="text-base font-semibold tracking-tight">Captain</span>
        </div>
        <div className="rounded-xl border bg-card p-6 shadow-sm">
          <h1 className="text-base font-semibold">{props.title}</h1>
          <p className="mt-1 mb-5 text-sm text-muted-foreground">{props.description}</p>
          {props.children}
        </div>
      </div>
    </div>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="8" className="fill-foreground" />
      <path
        d="M16 6l8 4.5v11L16 26l-8-4.5v-11z"
        fill="none"
        className="stroke-background"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="16" r="3" className="fill-primary" />
    </svg>
  );
}

function useAuthForm<T extends Record<string, string>>(initial: T) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const bind = (name: keyof T & string) => ({
    value: values[name],
    onChange: (event: { target: { value: string } }) =>
      setValues((v) => ({ ...v, [name]: event.target.value })),
    'aria-invalid': errors[name] !== undefined || undefined,
  });
  const run = async (action: () => Promise<void>) => {
    setPending(true);
    setErrors({});
    setMessage(null);
    try {
      await action();
    } catch (error) {
      if (error instanceof ApiError) {
        setErrors(error.fieldErrors());
        setMessage(error.issues.length > 0 ? null : error.message);
      } else setMessage('Could not reach the server.');
    } finally {
      setPending(false);
    }
  };
  return { values, errors, message, pending, bind, run };
}

export function LoginPage() {
  const session = useSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  const search = useSearch({ from: '/login' });
  const status = useQuery(statusQuery);
  const form = useAuthForm({ email: '', password: '' });

  if (session !== null) return <Navigate to={search.redirect ?? '/'} />;
  if (status.data?.bootstrapped === false) return <Navigate to="/setup" />;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void form.run(async () => {
      await login(client, form.values.email, form.values.password);
      await navigate({ to: search.redirect ?? '/' });
    });
  };

  return (
    <AuthCard title="Sign in" description="Use your Captain admin account.">
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <Field label="Email" error={form.errors.email}>
          {(id) => (
            <Input
              id={id}
              type="email"
              autoComplete="username"
              autoFocus
              required
              {...form.bind('email')}
            />
          )}
        </Field>
        <Field label="Password" error={form.errors.password}>
          {(id) => (
            <Input
              id={id}
              type="password"
              autoComplete="current-password"
              required
              {...form.bind('password')}
            />
          )}
        </Field>
        {form.message && (
          <p
            role="alert"
            className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {form.message}
          </p>
        )}
        <Button type="submit" disabled={form.pending}>
          {form.pending && <Loader2 className="animate-spin" />}
          Sign in
        </Button>
      </form>
    </AuthCard>
  );
}

export function SetupPage() {
  const session = useSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  const status = useQuery(statusQuery);
  const form = useAuthForm({ displayName: '', email: '', password: '' });

  if (status.data?.bootstrapped === true)
    return <Navigate to={session === null ? '/login' : '/'} />;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void form.run(async () => {
      await bootstrap(client, {
        email: form.values.email,
        password: form.values.password,
        ...(form.values.displayName.trim() ? { displayName: form.values.displayName.trim() } : {}),
      });
      await navigate({ to: '/' });
    });
  };

  return (
    <AuthCard
      title="Welcome aboard"
      description="Create the first administrator. It gets full access; invite your team afterwards."
    >
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <Field label="Your name" error={form.errors.displayName}>
          {(id) => <Input id={id} autoComplete="name" autoFocus {...form.bind('displayName')} />}
        </Field>
        <Field label="Email" error={form.errors.email} required>
          {(id) => <Input id={id} type="email" autoComplete="username" {...form.bind('email')} />}
        </Field>
        <Field
          label="Password"
          error={form.errors.password}
          description="At least 8 characters. A passphrase works well."
          required
        >
          {(id) => (
            <Input id={id} type="password" autoComplete="new-password" {...form.bind('password')} />
          )}
        </Field>
        {form.message && (
          <p
            role="alert"
            className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {form.message}
          </p>
        )}
        <Button type="submit" disabled={form.pending}>
          {form.pending && <Loader2 className="animate-spin" />}
          Create account
        </Button>
      </form>
    </AuthCard>
  );
}
