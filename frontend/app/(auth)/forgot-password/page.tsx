import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ForgotPasswordForm } from '@/components/auth-forms';
import { RedirectIfSignedIn } from '@/components/shell/guards';

export const metadata: Metadata = { title: 'Forgot password' };

export default function Page() {
  return (
    <Suspense>
      <RedirectIfSignedIn><ForgotPasswordForm /></RedirectIfSignedIn>
    </Suspense>
  );
}
