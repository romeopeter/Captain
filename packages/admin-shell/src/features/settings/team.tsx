import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, ShieldCheck, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useConfirm } from '@/components/confirm';
import { type Column, DataTable } from '@/components/data-table';
import { Field } from '@/components/form';
import { Empty, Page, PageHeader } from '@/components/page';
import { StatusBadge } from '@/components/status';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, api, errorMessage } from '@/lib/api';
import { useMe, usePermissions } from '@/lib/auth';
import { timeAgo } from '@/lib/format';
import type { Page as PageOf, PublicRole, PublicUser, RegisteredPermission } from '@/lib/types';

const usersQuery = {
  queryKey: ['core', 'users'] as const,
  queryFn: () => api.get<PageOf<PublicUser>>('/admin/users', { pageSize: 100 }),
};
const rolesQuery = {
  queryKey: ['core', 'roles'] as const,
  queryFn: () => api.get<PublicRole[]>('/admin/roles'),
};
const permissionsQuery = {
  queryKey: ['core', 'permissions'] as const,
  queryFn: () => api.get<RegisteredPermission[]>('/admin/permissions'),
};

export function UsersPage() {
  const { can } = usePermissions();
  const me = useMe();
  const users = useQuery(usersQuery);
  const roles = useQuery({ ...rolesQuery, enabled: can('core.roles.read') });
  const [editing, setEditing] = useState<PublicUser | 'new' | null>(null);
  const roleName = (id: string) => roles.data?.find((role) => role.id === id)?.name ?? id;
  const columns: Array<Column<PublicUser>> = [
    {
      id: 'user',
      header: 'User',
      cell: ({ row }) => (
        <div>
          <p className="font-medium">
            {row.original.displayName ?? row.original.email}
            {row.original.id === me.data?.user.id && (
              <span className="ml-1.5 text-xs font-normal text-muted-foreground">(you)</span>
            )}
          </p>
          {row.original.displayName && (
            <p className="text-xs text-muted-foreground">{row.original.email}</p>
          )}
        </div>
      ),
    },
    {
      id: 'role',
      header: 'Role',
      cell: ({ row }) => (
        <Badge variant="secondary" className="font-mono text-[11px]">
          {roleName(row.original.roleId)}
        </Badge>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      cell: ({ row }) => <StatusBadge status={row.original.isActive ? 'active' : 'inactive'} />,
      meta: { className: 'w-28' },
    },
    {
      id: 'login',
      header: 'Last sign-in',
      cell: ({ row }) => (
        <span className="text-muted-foreground">
          {row.original.lastLoginAt ? timeAgo(row.original.lastLoginAt) : 'Never'}
        </span>
      ),
      meta: { className: 'w-36 text-right' },
    },
  ];
  return (
    <Page>
      <PageHeader
        title="Users"
        description="People who can sign in to this admin. What they can do depends on their role."
        actions={
          can('core.users.write') && (
            <Button size="sm" onClick={() => setEditing('new')}>
              <Plus /> Invite user
            </Button>
          )
        }
      />
      <DataTable
        columns={columns}
        data={users.data?.items}
        loading={users.isPending}
        rowKey={(user) => user.id}
        onRowClick={can('core.users.write') ? setEditing : undefined}
        empty={<Empty icon={<Users />} title="No users" />}
      />
      <Sheet open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <SheetContent className="w-full gap-0 sm:max-w-md">
          {editing !== null && (
            <UserForm
              key={editing === 'new' ? 'new' : editing.id}
              user={editing === 'new' ? null : editing}
              roles={roles.data ?? []}
              self={me.data?.user.id}
              onDone={() => setEditing(null)}
            />
          )}
        </SheetContent>
      </Sheet>
    </Page>
  );
}

function UserForm({
  user,
  roles,
  self,
  onDone,
}: {
  user: PublicUser | null;
  roles: PublicRole[];
  self?: string;
  onDone(): void;
}) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const [form, setForm] = useState({
    email: user?.email ?? '',
    displayName: user?.displayName ?? '',
    password: '',
    roleId: user?.roleId ?? roles.find((role) => !role.isSystem)?.id ?? roles[0]?.id ?? '',
    isActive: user?.isActive ?? true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => {
      const body = {
        email: form.email,
        displayName: form.displayName || null,
        roleId: form.roleId,
        ...(user ? { isActive: form.isActive } : {}),
        ...(form.password ? { password: form.password } : {}),
      };
      return user ? api.patch(`/admin/users/${user.id}`, body) : api.post('/admin/users', body);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: usersQuery.queryKey });
      toast.success(user ? 'User saved' : 'User created: share the password with them securely');
      onDone();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.issues.length > 0) setErrors(error.fieldErrors());
      else toast.error(errorMessage(error));
    },
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/admin/users/${user?.id}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: usersQuery.queryKey });
      toast.success('User removed');
      onDone();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>{user ? (user.displayName ?? user.email) : 'Invite user'}</SheetTitle>
        <SheetDescription>
          {user
            ? 'Update details, role or access.'
            : 'Create an account with a temporary password.'}
        </SheetDescription>
      </SheetHeader>
      <div className="grid flex-1 content-start gap-4 overflow-y-auto p-4">
        <Field label="Name" error={errors.displayName}>
          {(id) => (
            <Input
              id={id}
              value={form.displayName}
              onChange={(e) => setForm({ ...form, displayName: e.target.value })}
            />
          )}
        </Field>
        <Field label="Email" error={errors.email} required>
          {(id) => (
            <Input
              id={id}
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          )}
        </Field>
        <Field
          label={user ? 'New password' : 'Password'}
          error={errors.password}
          required={!user}
          description={
            user ? 'Leave empty to keep the current password.' : 'At least 8 characters.'
          }
        >
          {(id) => (
            <Input
              id={id}
              type="password"
              autoComplete="new-password"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
          )}
        </Field>
        <Field label="Role" error={errors.roleId}>
          {(id) => (
            <Select value={form.roleId} onValueChange={(roleId) => setForm({ ...form, roleId })}>
              <SelectTrigger id={id} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {roles.map((role) => (
                  <SelectItem key={role.id} value={role.id}>
                    {role.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <label className="flex items-center justify-between rounded-md border px-3 py-2 text-[13px]">
          <span>
            Active
            <span className="block text-xs text-muted-foreground">
              Inactive users cannot sign in.
            </span>
          </span>
          <Switch
            checked={form.isActive}
            disabled={user?.id === self}
            onCheckedChange={(isActive) => setForm({ ...form, isActive })}
          />
        </label>
      </div>
      <SheetFooter className="flex-row border-t">
        {user && user.id !== self && (
          <Button
            variant="ghost"
            className="mr-auto text-destructive hover:text-destructive"
            onClick={async () => {
              if (
                await confirm({
                  title: `Remove ${user.email}?`,
                  confirmLabel: 'Remove',
                  destructive: true,
                })
              )
                remove.mutate();
            }}
          >
            <Trash2 /> Remove
          </Button>
        )}
        <Button onClick={() => save.mutate()} disabled={save.isPending}>
          {save.isPending && <Loader2 className="animate-spin" />}
          {user ? 'Save' : 'Create user'}
        </Button>
      </SheetFooter>
    </>
  );
}

export function RolesPage() {
  const { can } = usePermissions();
  const roles = useQuery(rolesQuery);
  const [editing, setEditing] = useState<PublicRole | 'new' | null>(null);
  const columns: Array<Column<PublicRole>> = [
    {
      id: 'name',
      header: 'Role',
      cell: ({ row }) => (
        <div>
          <p className="font-mono font-medium">{row.original.name}</p>
          {row.original.description && (
            <p className="text-xs text-muted-foreground">{row.original.description}</p>
          )}
        </div>
      ),
    },
    {
      id: 'grants',
      header: 'Grants',
      cell: ({ row }) => (
        <div className="flex max-w-xl flex-wrap gap-1">
          {row.original.permissions.slice(0, 6).map((permission) => (
            <Badge key={permission} variant="secondary" className="font-mono text-[10px]">
              {permission}
            </Badge>
          ))}
          {row.original.permissions.length > 6 && (
            <span className="text-xs text-muted-foreground">
              +{row.original.permissions.length - 6}
            </span>
          )}
        </div>
      ),
    },
    {
      id: 'system',
      header: '',
      cell: ({ row }) =>
        row.original.isSystem && (
          <Badge variant="outline" className="text-[10px]">
            System
          </Badge>
        ),
      meta: { className: 'w-20 text-right' },
    },
  ];
  return (
    <Page>
      <PageHeader
        title="Roles & Permissions"
        description="Roles bundle grants: exact permissions, wildcards like commerce.*, or * for everything."
        actions={
          can('core.roles.write') && (
            <Button size="sm" onClick={() => setEditing('new')}>
              <Plus /> New role
            </Button>
          )
        }
      />
      <DataTable
        columns={columns}
        data={roles.data}
        loading={roles.isPending}
        rowKey={(role) => role.id}
        onRowClick={
          can('core.roles.write') ? (role) => !role.isSystem && setEditing(role) : undefined
        }
        empty={<Empty icon={<ShieldCheck />} title="No roles" />}
      />
      <Sheet open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <SheetContent className="w-full gap-0 sm:max-w-lg">
          {editing !== null && (
            <RoleForm
              key={editing === 'new' ? 'new' : editing.id}
              role={editing === 'new' ? null : editing}
              onDone={() => setEditing(null)}
            />
          )}
        </SheetContent>
      </Sheet>
    </Page>
  );
}

function RoleForm({ role, onDone }: { role: PublicRole | null; onDone(): void }) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const catalogue = useQuery(permissionsQuery);
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [grants, setGrants] = useState<Set<string>>(new Set(role?.permissions ?? []));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const byModule = new Map<string, RegisteredPermission[]>();
  for (const permission of catalogue.data ?? [])
    byModule.set(permission.module, [...(byModule.get(permission.module) ?? []), permission]);
  const toggle = (key: string, on: boolean) =>
    setGrants((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const save = useMutation({
    mutationFn: () => {
      const body = { name, description: description || null, permissions: [...grants] };
      return role ? api.patch(`/admin/roles/${role.id}`, body) : api.post('/admin/roles', body);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: rolesQuery.queryKey });
      toast.success('Role saved');
      onDone();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.issues.length > 0) setErrors(error.fieldErrors());
      else toast.error(errorMessage(error));
    },
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/admin/roles/${role?.id}`),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: rolesQuery.queryKey });
      toast.success('Role deleted');
      onDone();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>{role ? role.name : 'New role'}</SheetTitle>
        <SheetDescription>Only permissions of active modules are listed.</SheetDescription>
      </SheetHeader>
      <div className="grid flex-1 content-start gap-4 overflow-y-auto p-4">
        <Field
          label="Name"
          error={errors.name}
          required
          description="Lowercase, e.g. editor or fulfilment"
        >
          {(id) => (
            <Input
              id={id}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="font-mono"
            />
          )}
        </Field>
        <Field label="Description" error={errors.description}>
          {(id) => (
            <Textarea
              id={id}
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          )}
        </Field>
        {errors.permissions && <p className="text-xs text-destructive">{errors.permissions}</p>}
        {[...byModule].map(([module, permissions]) => {
          const wildcard = `${permissions[0]?.key.split('.')[0]}.*`;
          return (
            <fieldset key={module} className="rounded-md border">
              <legend className="ml-2 px-1 font-mono text-xs font-medium">{module}</legend>
              <label className="flex items-center gap-2 border-b px-3 py-2 text-[13px]">
                <Checkbox
                  checked={grants.has(wildcard)}
                  onCheckedChange={(checked) => toggle(wildcard, checked === true)}
                />
                <span className="font-mono text-xs">{wildcard}</span>
                <span className="text-xs text-muted-foreground">
                  everything in {module}, including future permissions
                </span>
              </label>
              <ul className="grid gap-1.5 p-3">
                {permissions.map((permission) => (
                  <li key={permission.key}>
                    <label className="flex items-start gap-2 text-[13px]">
                      <Checkbox
                        className="mt-0.5"
                        checked={grants.has(wildcard) || grants.has(permission.key)}
                        disabled={grants.has(wildcard)}
                        onCheckedChange={(checked) => toggle(permission.key, checked === true)}
                      />
                      <span>
                        <span className="font-mono text-xs">{permission.key}</span>
                        <span className="block text-xs text-muted-foreground">
                          {permission.description}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </fieldset>
          );
        })}
      </div>
      <SheetFooter className="flex-row border-t">
        {role && (
          <Button
            variant="ghost"
            className="mr-auto text-destructive hover:text-destructive"
            onClick={async () => {
              if (
                await confirm({
                  title: `Delete the ${role.name} role?`,
                  description: 'Roles assigned to users cannot be deleted.',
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
        <Button onClick={() => save.mutate()} disabled={save.isPending || !name}>
          {save.isPending && <Loader2 className="animate-spin" />}
          Save role
        </Button>
      </SheetFooter>
    </>
  );
}
