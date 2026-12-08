'use client';

import { RequirePermission } from '@/components/shell/guards';
import { TeamView } from '@/components/business/team';

export default function TeamPage() {
  return (
    <RequirePermission perm="staff.read">
      <TeamView />
    </RequirePermission>
  );
}
