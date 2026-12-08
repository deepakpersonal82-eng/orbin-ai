'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Bell, LogOut, Menu, Monitor, Moon, Settings, Sun, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk, useTenant } from '@/lib/queries';
import { initials } from '@/lib/format';
import { useTheme, type ThemePreference } from '@/components/theme';
import { cn } from '@/components/ui/cn';
import { Button } from '@/components/ui/button';
import { visibleNav } from './nav';
import { Logo } from './logo';

export function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => setMobileOpen(false), [pathname]);

  return (
    <div className="flex min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[200] focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:shadow-pop">
        Skip to content
      </a>
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 lg:block">
        <Sidebar />
      </aside>
      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-black/50 animate-fade-in" onClick={() => setMobileOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-64 animate-pop-in">
            <Sidebar onClose={() => setMobileOpen(false)} />
          </div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onMenu={() => setMobileOpen(true)} />
        <main id="main" className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}

function Sidebar({ onClose }: { onClose?: () => void }) {
  const pathname = usePathname();
  const { can, isPlatform } = useAuth();
  const tenant = useTenant();
  const groups = visibleNav(can, isPlatform);
  const isActive = (href: string, exact?: boolean) => (href === '/' || exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`));

  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-fg">
      <div className="flex h-14 items-center justify-between px-4">
        <Link href="/" className="flex items-center gap-2.5 rounded-md focus-visible:outline-offset-4">
          <Logo />
        </Link>
        {onClose && (
          <button onClick={onClose} className="rounded-md p-1.5 text-sidebar-muted hover:bg-sidebar-active hover:text-white" aria-label="Close navigation">
            <X className="size-4" />
          </button>
        )}
      </div>
      {tenant.data && (
        <div className="mx-3 mb-2 rounded-lg border border-white/5 bg-white/[0.03] px-3 py-2">
          <p className="truncate text-[13px] font-medium text-white">{tenant.data.name}</p>
          <p className="truncate text-[11px] text-sidebar-muted">{tenant.data.slug}</p>
        </div>
      )}
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-3 scrollbar-thin" aria-label="Main">
        {groups.map((group) => (
          <div key={group.label}>
            <p className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wide text-sidebar-muted uppercase">{group.label}</p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active = isActive(item.href, item.exact);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex items-center gap-2.5 rounded-md px-2.5 py-[7px] text-[13px] font-medium transition-colors',
                        active ? 'bg-sidebar-active text-white' : 'text-sidebar-fg/80 hover:bg-sidebar-active/60 hover:text-white',
                      )}
                    >
                      <item.icon className={cn('size-4 shrink-0', active ? 'text-[var(--ring)]' : 'text-sidebar-muted')} aria-hidden />
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </div>
  );
}

function Topbar({ onMenu }: { onMenu: () => void }) {
  const { user, can, signOut, role, isPlatform } = useAuth();
  const router = useRouter();
  const unread = useQuery({
    queryKey: qk.unread,
    queryFn: () => api<{ count: number }>('/notifications/unread-count'),
    enabled: can('notifications.read') && !isPlatform,
    refetchInterval: 60_000,
  });
  const count = unread.data?.count ?? 0;

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-surface/85 px-4 backdrop-blur sm:px-6 lg:px-8">
      <Button variant="ghost" size="icon" className="lg:hidden" onClick={onMenu} aria-label="Open navigation">
        <Menu className="size-5" />
      </Button>
      <div className="flex-1" />
      <ThemeMenu />
      {can('notifications.read') && !isPlatform && (
        <Link href="/notifications" className="relative grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg" aria-label={`Notifications${count ? `, ${count} unread` : ''}`}>
          <Bell className="size-[18px]" />
          {count > 0 && (
            <span className="absolute right-1 top-1 grid min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-4 text-white tabular-nums">
              {count > 99 ? '99+' : count}
            </span>
          )}
        </Link>
      )}
      <UserMenu
        name={user?.display_name || user?.email || ''}
        email={user?.email ?? ''}
        role={role}
        onSettings={() => router.push('/settings')}
        onSignOut={async () => {
          await signOut();
          router.replace('/login');
        }}
      />
    </header>
  );
}

function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);
  return ref;
}

function ThemeMenu() {
  const { theme, resolved, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const options: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
    { value: 'light', label: 'Light', icon: Sun },
    { value: 'dark', label: 'Dark', icon: Moon },
    { value: 'system', label: 'System', icon: Monitor },
  ];
  const Icon = resolved === 'dark' ? Moon : Sun;
  return (
    <div className="relative" ref={ref}>
      <Button variant="ghost" size="icon" onClick={() => setOpen((o) => !o)} aria-label="Change theme" aria-expanded={open} aria-haspopup="menu">
        <Icon className="size-[18px]" />
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 mt-1.5 w-36 rounded-lg border border-border bg-surface p-1 shadow-pop animate-pop-in">
          {options.map((o) => (
            <button
              key={o.value}
              role="menuitemradio"
              aria-checked={theme === o.value}
              onClick={() => {
                setTheme(o.value);
                setOpen(false);
              }}
              className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[13px]', theme === o.value ? 'bg-surface-2 text-fg' : 'text-muted hover:bg-surface-2 hover:text-fg')}
            >
              <o.icon className="size-4" /> {o.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function UserMenu({ name, email, role, onSettings, onSignOut }: { name: string; email: string; role?: string; onSettings: () => void; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 rounded-lg p-1 pr-2 hover:bg-surface-2" aria-label="Account menu" aria-expanded={open} aria-haspopup="menu">
        <span className="grid size-7 place-items-center rounded-full bg-primary-soft text-[11px] font-semibold text-primary-soft-fg">{initials(name)}</span>
        <span className="hidden max-w-36 truncate text-[13px] font-medium text-fg sm:block">{name || '…'}</span>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 mt-1.5 w-60 rounded-lg border border-border bg-surface p-1 shadow-pop animate-pop-in">
          <div className="border-b border-border px-2.5 py-2">
            <p className="truncate text-[13px] font-medium text-fg">{name}</p>
            <p className="truncate text-xs text-muted">{email}</p>
            {role && <p className="mt-1 text-[11px] font-medium tracking-wide text-subtle uppercase">{role.replace(/_/g, ' ')}</p>}
          </div>
          <button role="menuitem" onClick={() => { setOpen(false); onSettings(); }} className="mt-1 flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] text-muted hover:bg-surface-2 hover:text-fg">
            <Settings className="size-4" /> Account settings
          </button>
          <button role="menuitem" onClick={() => { setOpen(false); onSignOut(); }} className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] text-danger hover:bg-danger-soft">
            <LogOut className="size-4" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}
