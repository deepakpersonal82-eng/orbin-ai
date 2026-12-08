'use client';

import { useState } from 'react';
import { Check, Copy, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { RequirePermission } from '@/components/shell/guards';
import { Card, CardBody, CardHeader, Notice, PageHeader } from '@/components/ui/display';
import { Button } from '@/components/ui/button';
import { PlatformPrivacy } from '@/components/account/platform-privacy';

export default function PrivacyPage() {
  return (
    <RequirePermission tenantOnly={false}>
      <Privacy />
    </RequirePermission>
  );
}

function Privacy() {
  const { isPlatform } = useAuth();
  return isPlatform ? <PlatformPrivacy /> : <TenantPrivacy />;
}

const EXPORTED = [
  'Workspace details (name, slug, category)',
  'Team members and their roles',
  'Business locations',
  'Customers',
  'Conversations',
  'Appointments',
  'Usage events',
];

function TenantPrivacy() {
  const { user } = useAuth();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!user?.tenantId) return;
    await navigator.clipboard.writeText(user.tenantId);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <>
      <PageHeader title="Privacy & data" description="How data export and deletion requests work for your workspace." />
      <div className="grid max-w-5xl gap-6 lg:grid-cols-5">
        <div className="space-y-6 lg:col-span-3">
          <Notice tone="info" title="Requests are handled by ORBIN platform operators">
            Data export and deletion requests are processed by ORBIN&apos;s platform team after identity checks. They cannot be started from a business workspace — contact ORBIN support and include your workspace ID below.
          </Notice>
          <Card>
            <CardHeader title="Your workspace ID" description="Include this ID in any privacy request." />
            <CardBody>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-lg border border-border bg-surface-2 px-3 py-2 font-mono text-xs text-fg">{user?.tenantId ?? '—'}</code>
                <Button variant="secondary" onClick={copy} disabled={!user?.tenantId} aria-live="polite">
                  {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              </div>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="How it works" />
            <CardBody>
              <ol className="space-y-3 text-sm text-muted">
                {[
                  'Send a request to ORBIN support from an administrator account, stating whether you need an export or deletion.',
                  'A platform operator verifies the request and approves or rejects it. Every step is recorded in the platform audit log.',
                  'Approved exports are generated as a newline-delimited JSON (NDJSON) file and shared securely. Export files expire automatically.',
                ].map((step, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary-soft-fg">{i + 1}</span>
                    <span className="pt-0.5">{step}</span>
                  </li>
                ))}
              </ol>
            </CardBody>
          </Card>
        </div>
        <Card className="h-fit lg:col-span-2">
          <CardHeader title="What an export contains" />
          <CardBody>
            <ul className="space-y-2 text-sm">
              {EXPORTED.map((item) => (
                <li key={item} className="flex items-start gap-2 text-fg">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" /> {item}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
