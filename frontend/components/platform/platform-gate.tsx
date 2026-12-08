'use client';
import { createContext, useContext } from 'react';
import { ShieldOff } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { EmptyState, PageHeader } from '@/components/ui/display';
import { LinkButton } from '@/components/ui/button';
const MfaLostContext = createContext<() => void>(() => undefined);
export const useMfaLost = () => useContext(MfaLostContext);
export function PlatformGate({ title, children }: { title: string; children: React.ReactNode }) {
  const { isPlatform } = useAuth();
  if (!isPlatform) return <EmptyState icon={ShieldOff} title="ORBIN platform owners only" description="This area is for ORBIN platform operators. Business accounts manage their workspace from the dashboard." action={<LinkButton href="/">Go to dashboard</LinkButton>} className="py-24" />;
  return <MfaLostContext.Provider value={() => undefined}><PageHeader title={title} description="Platform owner console" />{children}</MfaLostContext.Provider>;
}
