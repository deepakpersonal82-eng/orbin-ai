import type { Metadata } from 'next';
import { Suspense } from 'react';
import { LoginForm } from '@/components/auth-forms';
import { RedirectIfSignedIn } from '@/components/shell/guards';

export const metadata: Metadata = { title: 'Sign in' };

export default function Page() {
  return (
    <Suspense>
      <RedirectIfSignedIn><LoginForm /></RedirectIfSignedIn>
    </Suspense>
  );
}
