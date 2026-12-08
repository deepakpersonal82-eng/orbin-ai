'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Loader2, ShieldOff } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { EmptyState } from '@/components/ui/display';
import { LinkButton } from '@/components/ui/button';

function FullPageLoader({ label = 'Loading your workspace…' }: { label?: string }) {
  return (
    <div className="grid min-h-dvh place-items-center" role="status">
      <div className="flex items-center gap-2 text-sm text-muted">
        <Loader2 className="size-4 animate-spin" /> {label}
      </div>
    </div>
  );
}

/** Redirects to /login when there is no session; preserves the target in ?next=. */
export function RequireSession({ children }: { children: React.ReactNode }) {
  const { ready, signedIn, user, userLoading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (ready && !signedIn) router.replace(pathname && pathname !== '/' ? `/login?next=${encodeURIComponent(pathname)}` : '/login');
  }, [ready, signedIn, router, pathname]);

  if (!ready || !signedIn || (userLoading && !user)) return <FullPageLoader />;
  return <>{children}</>;
}

/** Redirects signed-in users away from the auth pages. */
export function RedirectIfSignedIn({ children }: { children: React.ReactNode }) {
  const { ready, signedIn } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (ready && signedIn) {
      const next = new URLSearchParams(window.location.search).get('next');
      router.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : '/');
    }
  }, [ready, signedIn, router]);
  if (!ready || signedIn) return <FullPageLoader label="Loading…" />;
  return <>{children}</>;
}

/** Page-level permission gate; mirrors the backend guard so users see a clear message instead of a 403. */
export function RequirePermission({ perm, children, tenantOnly = true }: { perm?: string | string[]; children: React.ReactNode; tenantOnly?: boolean }) {
  const { can, isPlatform } = useAuth();
  const list = perm ? (Array.isArray(perm) ? perm : [perm]) : [];
  if ((tenantOnly && isPlatform) || !can(...list)) {
    return (
      <EmptyState
        icon={ShieldOff}
        title="You don't have access to this page"
        description={
          tenantOnly && isPlatform
            ? 'Platform operator accounts cannot open business workspace pages.'
            : `This page requires the ${list.join(', ')} permission. Ask a workspace administrator for access.`
        }
        action={<LinkButton href={isPlatform ? '/platform' : '/'}>Go back</LinkButton>}
        className="py-24"
      />
    );
  }
  return <>{children}</>;
}
