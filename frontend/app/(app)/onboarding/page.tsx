'use client';

import { RequirePermission } from '@/components/shell/guards';
import { OnboardingView } from '@/components/business/onboarding';

export default function OnboardingPage() {
  return (
    <RequirePermission perm="tenant.read">
      <OnboardingView />
    </RequirePermission>
  );
}
