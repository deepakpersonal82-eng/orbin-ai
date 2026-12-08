'use client';

import { Suspense } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { RequirePermission } from '@/components/shell/guards';
import { PageHeader, LoadingBlock } from '@/components/ui/display';
import { Tabs } from '@/components/ui/tabs';
import { useAuth } from '@/lib/auth';
import { ProfileTab } from '@/components/business/profile-tab';
import { ServicesTab } from '@/components/business/services-tab';
import { FaqsTab, HolidaysTab, HoursTab, PoliciesTab } from '@/components/business/setup-tabs';

const TABS = ['profile', 'services', 'hours', 'holidays', 'faqs', 'policies'] as const;
type Tab = (typeof TABS)[number];

function BusinessContent() {
  const { can } = useAuth();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const requested = params.get('tab') as Tab | null;
  const visible: Record<Tab, boolean> = {
    profile: true,
    services: can('services.read'),
    hours: true,
    holidays: true,
    faqs: can('knowledge.read'),
    policies: can('knowledge.read'),
  };
  const tab: Tab = requested && TABS.includes(requested) && visible[requested] ? requested : 'profile';
  const setTab = (t: Tab) => router.replace(t === 'profile' ? pathname : `${pathname}?tab=${t}`, { scroll: false });

  return (
    <>
      <PageHeader title="Business profile" description="Your business details, services, opening hours and the policies your AI receptionist uses." />
      <Tabs<Tab>
        className="mb-6"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'profile', label: 'Profile' },
          { value: 'services', label: 'Services', hidden: !visible.services },
          { value: 'hours', label: 'Hours' },
          { value: 'holidays', label: 'Holidays' },
          { value: 'faqs', label: 'FAQs', hidden: !visible.faqs },
          { value: 'policies', label: 'Policies', hidden: !visible.policies },
        ]}
      />
      {tab === 'profile' && <ProfileTab />}
      {tab === 'services' && <ServicesTab />}
      {tab === 'hours' && <HoursTab />}
      {tab === 'holidays' && <HolidaysTab />}
      {tab === 'faqs' && <FaqsTab />}
      {tab === 'policies' && <PoliciesTab />}
    </>
  );
}

export default function BusinessPage() {
  return (
    <RequirePermission perm="tenant.read">
      <Suspense fallback={<LoadingBlock />}>
        <BusinessContent />
      </Suspense>
    </RequirePermission>
  );
}
