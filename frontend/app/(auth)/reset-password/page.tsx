import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ResetPasswordForm } from '@/components/auth-forms';
import { RedirectIfSignedIn } from '@/components/shell/guards';

export const metadata: Metadata = { title: 'Reset password' };

export default function Page() {
  return (
    <Suspense>
      <RedirectIfSignedIn><ResetPasswordForm /></RedirectIfSignedIn>
    </Suspense>
  );
}
