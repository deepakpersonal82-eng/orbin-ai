import type { Metadata } from 'next';
import { Suspense } from 'react';
import { RegisterForm } from '@/components/auth-forms';
import { RedirectIfSignedIn } from '@/components/shell/guards';

export const metadata: Metadata = { title: 'Create account' };

export default function Page() {
  return (
    <Suspense>
      <RedirectIfSignedIn><RegisterForm /></RedirectIfSignedIn>
    </Suspense>
  );
}
