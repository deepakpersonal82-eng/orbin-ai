'use client';

import { api } from '@/lib/api';
import { useApiMutation } from '@/lib/queries';

/** Query keys for the platform-owner console (all under 'platform' so MFA re-verification can refresh them at once). */
export const pk = {
  overview: ['platform', 'overview'] as const,
  tenants: ['platform', 'tenants'] as const,
  tenant: (id: string) => ['platform', 'tenants', id] as const,
  categories: ['platform', 'categories'] as const,
  questionnaires: ['platform', 'questionnaires'] as const,
  questionnaire: (code: string) => ['platform', 'questionnaires', code] as const,
  audit: (limit: number) => ['platform', 'audit', limit] as const,
  health: ['platform', 'health'] as const,
};

/** Suspend or reactivate a business; refreshes every platform view. */
export function useTenantStatusMutation() {
  return useApiMutation<{ id: string; action: 'suspend' | 'reactivate' }, { id: string; name: string; status: string }>({
    mutationFn: ({ id, action }) => api(`/platform/tenants/${id}/${action}`, { method: 'POST' }),
    invalidate: [['platform']],
    success: (d) => `${d.name} is now ${d.status}`,
    errorTitle: 'Could not change business status',
  });
}
