import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { ChevronsUpDown, LogOut, Moon, Sun } from 'lucide-react';
import { iconFor } from '@/components/icon';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
} from '@/components/ui/sidebar';
import { contentTypesQuery } from '@/features/content/queries';
import { logout } from '@/lib/auth';
import { useTheme } from '@/lib/theme';
import type { AdminManifest, ContentTypeDto, NavItem, Principal } from '@/lib/types';
import { Logo } from './auth-pages';

const GROUP_LABELS: Record<string, string> = { main: 'Workspace', settings: 'Settings' };

/** Whether `pathname` is inside the nav item's section (the dashboard only matches exactly). */
export function isActivePath(path: string, pathname: string): boolean {
  if (path === '/') return pathname === '/';
  return pathname === path || pathname.startsWith(`${path}/`);
}

/** Groups navigation in manifest order; the most specific match wins the active state. */
export function groupNavigation(items: NavItem[]): Array<{ group: string; items: NavItem[] }> {
  const groups = new Map<string, NavItem[]>();
  for (const item of items) {
    const group = item.group ?? 'main';
    groups.set(group, [...(groups.get(group) ?? []), item]);
  }
  return [...groups].map(([group, list]) => ({ group, items: list }));
}

export function AppSidebar({ manifest, me }: { manifest: AdminManifest; me: Principal }) {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const activeItem = manifest.navigation
    .filter((item) => isActivePath(item.path, pathname))
    .sort((a, b) => b.path.length - a.path.length)[0];
  const contentActive = manifest.modules.some((m) => m.name === 'content');

  return (
    <Sidebar collapsible="icon" variant="sidebar">
      <SidebarHeader className="h-12 justify-center border-b">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="sm" asChild tooltip="Captain">
              <Link to="/">
                <Logo className="size-5 shrink-0" />
                <span className="font-semibold tracking-tight">Captain</span>
                <span className="ml-auto rounded bg-sidebar-accent px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  v{manifest.version}
                </span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {groupNavigation(manifest.navigation).map(({ group, items }) => (
          <SidebarGroup key={group}>
            <SidebarGroupLabel>{GROUP_LABELS[group] ?? group}</SidebarGroupLabel>
            <SidebarMenu>
              {items.map((item) => {
                const Icon = iconFor(item.icon);
                const active = activeItem?.id === item.id;
                return (
                  <SidebarMenuItem key={item.id}>
                    <SidebarMenuButton asChild isActive={active} tooltip={item.label} size="sm">
                      <Link to={item.path} data-nav-id={item.id}>
                        <Icon />
                        <span>{item.label}</span>
                      </Link>
                    </SidebarMenuButton>
                    {item.id === 'content.manager' && contentActive && active && (
                      <ContentTypeLinks pathname={pathname} />
                    )}
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter className="border-t">
        <UserMenu me={me} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

function ContentTypeLinks({ pathname }: { pathname: string }) {
  const types = useQuery(contentTypesQuery);
  const list: ContentTypeDto[] = pathname.startsWith('/content/builder') ? [] : (types.data ?? []);
  if (list.length === 0) return null;
  return (
    <SidebarMenuSub>
      {list.map((type) => {
        const segment = type.kind === 'single' ? type.apiId : type.pluralApiId;
        return (
          <SidebarMenuSubItem key={type.id}>
            <SidebarMenuSubButton
              asChild
              size="sm"
              isActive={isActivePath(`/content/${segment}`, pathname)}
            >
              <Link to="/content/$type" params={{ type: segment }}>
                <span>{type.displayName}</span>
              </Link>
            </SidebarMenuSubButton>
          </SidebarMenuSubItem>
        );
      })}
    </SidebarMenuSub>
  );
}

function UserMenu({ me }: { me: Principal }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const theme = useTheme();
  const name = me.user.displayName ?? me.user.email;
  const initials = name
    .split(/[\s@.]+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent">
              <Avatar className="size-7 rounded-md">
                <AvatarFallback className="rounded-md bg-primary/15 text-[11px] font-semibold text-primary">
                  {initials}
                </AvatarFallback>
              </Avatar>
              <div className="grid flex-1 text-left leading-tight">
                <span className="truncate text-[13px] font-medium">{name}</span>
                <span className="truncate text-xs text-muted-foreground">{me.role.name}</span>
              </div>
              <ChevronsUpDown className="ml-auto size-4" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" className="w-56">
            <DropdownMenuLabel className="font-normal">
              <div className="text-sm font-medium">{name}</div>
              <div className="text-xs text-muted-foreground">{me.user.email}</div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={theme.toggle}>
              {theme.resolved === 'dark' ? <Sun /> : <Moon />}
              {theme.resolved === 'dark' ? 'Light theme' : 'Dark theme'}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                logout(client);
                void navigate({ to: '/login' });
              }}
            >
              <LogOut />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
