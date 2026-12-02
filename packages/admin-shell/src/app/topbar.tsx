import { Link, useMatches } from '@tanstack/react-router';
import { BookOpen, Moon, Search, Sun } from 'lucide-react';
import { Fragment } from 'react';
import { Kbd } from '@/components/page';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { SidebarTrigger } from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useCurrentPageTitle } from '@/lib/page-title';
import { useTheme } from '@/lib/theme';

export function Topbar({ onSearch }: { onSearch(): void }) {
  const theme = useTheme();
  const matches = useMatches();
  const pageTitle = useCurrentPageTitle();
  const crumbs = matches
    .filter((match) => match.staticData.title !== undefined)
    .map((match) => ({ title: match.staticData.title as string, path: match.pathname }));
  if (pageTitle !== null) crumbs.push({ title: pageTitle, path: '' });
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

  return (
    <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur supports-[backdrop-filter]:bg-background/70">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4" />
      <Breadcrumb className="min-w-0 flex-1">
        <BreadcrumbList className="flex-nowrap text-[13px]">
          {crumbs.map((crumb, index) => (
            <Fragment key={`${crumb.path}-${crumb.title}`}>
              {index > 0 && <BreadcrumbSeparator />}
              <BreadcrumbItem className="min-w-0">
                {index === crumbs.length - 1 || crumb.path === '' ? (
                  <BreadcrumbPage className="truncate">{crumb.title}</BreadcrumbPage>
                ) : (
                  <BreadcrumbLink asChild>
                    <Link to={crumb.path}>{crumb.title}</Link>
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
            </Fragment>
          ))}
        </BreadcrumbList>
      </Breadcrumb>
      <Button
        variant="outline"
        size="sm"
        onClick={onSearch}
        className="h-8 w-44 justify-start gap-2 px-2.5 text-muted-foreground shadow-none md:w-60"
        aria-label="Open command palette"
      >
        <Search className="size-3.5" />
        <span className="text-[13px]">Search or jump to…</span>
        <Kbd className="ml-auto">{isMac ? '⌘' : 'Ctrl'} K</Kbd>
      </Button>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" className="size-8" asChild>
            <a href="/docs" target="_blank" rel="noreferrer" aria-label="API reference">
              <BookOpen />
            </a>
          </Button>
        </TooltipTrigger>
        <TooltipContent>API reference</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            onClick={theme.toggle}
            aria-label="Toggle theme"
          >
            {theme.resolved === 'dark' ? <Sun /> : <Moon />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{theme.resolved === 'dark' ? 'Light theme' : 'Dark theme'}</TooltipContent>
      </Tooltip>
    </header>
  );
}
