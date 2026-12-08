'use client';

import { useEffect } from 'react';
import { ErrorState } from '@/components/ui/display';

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return <ErrorState title="This page hit an unexpected error" error={error} onRetry={reset} className="py-24" />;
}
