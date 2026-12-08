import { RequireSession } from '@/components/shell/guards';
import { AppShell } from '@/components/shell/app-shell';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireSession>
      <AppShell>{children}</AppShell>
    </RequireSession>
  );
}
