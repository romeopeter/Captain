import { Link, Outlet, useMatches, useNavigate, useRouter } from '@tanstack/react-router';
import { Loader2, Lock, PlugZap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Empty, ErrorState } from '@/components/page';
import { Button } from '@/components/ui/button';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { useManifest, useMe, usePermissions } from '@/lib/auth';
import { safeRedirect } from '@/lib/redirect';
import { useSession } from '@/lib/session';
import { CommandPalette } from './command-palette';
import { AppSidebar } from './sidebar';
import { Topbar } from './topbar';

/** Signed-in frame: sidebar + topbar + the page, gated by module activation and permissions. */
export function AppLayout() {
  const session = useSession();
  const router = useRouter();
  const navigate = useNavigate();
  const me = useMe();
  const manifest = useManifest();
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Signed out while using the app (sign-out, expired or revoked token): go to sign-in once.
  useEffect(() => {
    if (session === null)
      void navigate({
        to: '/login',
        search: { redirect: safeRedirect(router.state.location.href) },
        replace: true,
      });
  }, [session, navigate, router]);

  if (session === null || me.isPending || manifest.isPending) {
    return (
      <div
        className="flex min-h-svh items-center justify-center text-muted-foreground"
        aria-busy="true"
      >
        <Loader2 className="size-5 animate-spin" />
      </div>
    );
  }
  if (me.isError || manifest.isError) {
    return (
      <div className="mx-auto max-w-md p-10">
        <ErrorState
          error={me.error ?? manifest.error}
          retry={() => void Promise.all([me.refetch(), manifest.refetch()])}
        />
      </div>
    );
  }

  return (
    <SidebarProvider>
      <AppSidebar manifest={manifest.data} me={me.data} />
      <SidebarInset className="min-w-0">
        <Topbar onSearch={() => setPaletteOpen(true)} />
        <main className="flex-1">
          <RouteGate />
        </main>
      </SidebarInset>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </SidebarProvider>
  );
}

/**
 * Pages declare the module and permission they need (`staticData`). A page of a disabled module, or
 * one the user may not open, renders an explanation instead, which covers bookmarked URLs after
 * a module is switched off.
 */
function RouteGate() {
  const matches = useMatches();
  const { isActive, can } = usePermissions();
  const module = matches.findLast((match) => match.staticData.module !== undefined)?.staticData
    .module;
  const permission = matches.findLast((match) => match.staticData.permission !== undefined)
    ?.staticData.permission;

  if (module !== undefined && !isActive(module)) {
    return (
      <Empty
        icon={<PlugZap />}
        title="This module is not enabled"
        description={
          <>
            This page belongs to the <code className="font-mono text-xs">{module}</code> module,
            which is switched off in <code className="font-mono text-xs">cpt.config.ts</code>.
          </>
        }
        action={
          <Button asChild variant="outline" size="sm">
            <Link to="/">Back to dashboard</Link>
          </Button>
        }
      />
    );
  }
  if (permission !== undefined && !can(permission)) {
    return (
      <Empty
        icon={<Lock />}
        title="You don't have access to this page"
        description={`It requires the "${permission}" permission.`}
      />
    );
  }
  return <Outlet />;
}
