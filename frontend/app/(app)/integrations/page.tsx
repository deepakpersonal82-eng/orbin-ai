'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, CreditCard, FlaskConical, MessageCircle, Phone, Plug, Settings2, type LucideIcon } from 'lucide-react';
import { api, ApiError, errorMessage, humanize } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk, useApiMutation, useOptions } from '@/lib/queries';
import { formatDateTime, relativeTime } from '@/lib/format';
import type { Integration } from '@/lib/types';
import { RequirePermission } from '@/components/shell/guards';
import { Badge, Card, ErrorState, LoadingBlock, Notice, PageHeader, StatusBadge } from '@/components/ui/display';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormError, Select, Switch } from '@/components/ui/form';
import { KeyValueEditor, objectToRows, rowsToObject, type KeyValue } from '@/components/ai/inputs';

type ChannelDef = { channel: string; label: string; description: string; icon: LucideIcon; providers: { value: string; label: string; simulated: boolean }[] };

/** Icons per channel; channels, providers and labels come from the backend (GET /meta/options). */
const ICONS: Record<string, LucideIcon> = { phone: Phone, whatsapp: MessageCircle, calendar: CalendarDays, payments: CreditCard };

export default function IntegrationsPage() {
  return (
    <RequirePermission perm="tenant.read">
      <Integrations />
    </RequirePermission>
  );
}

function Integrations() {
  const { can } = useAuth();
  const list = useQuery({ queryKey: qk.integrations, queryFn: () => api<Integration[]>('/integrations') });
  const meta = useOptions();
  const CHANNELS: ChannelDef[] = (meta.options?.integrationChannels ?? []).map((c) => ({
    channel: c.value,
    label: c.label,
    description: c.description ?? '',
    icon: ICONS[c.value] ?? Plug,
    providers: c.providers,
  }));
  const [editing, setEditing] = useState<ChannelDef | null>(null);
  const [results, setResults] = useState<Record<string, { ok: boolean; message: string }>>({});

  const test = useApiMutation({
    mutationFn: (id: string) => api<{ id: string; ok: boolean; simulated: boolean; provider: string }>(`/integrations/${id}/test`, { method: 'POST' }),
    invalidate: [qk.integrations],
    success: (d) => (d.simulated ? 'Connection test passed (simulated provider)' : 'Connection test passed'),
    errorTitle: 'Connection test failed',
    onSuccess: (d) => setResults((r) => ({ ...r, [d.id]: { ok: true, message: d.simulated ? 'Test passed — simulated provider, no real messages are sent.' : 'Test passed.' } })),
  });

  const runTest = (id: string) =>
    test.mutate(id, {
      onError: (e) =>
        setResults((r) => ({
          ...r,
          [id]: {
            ok: false,
            message:
              e instanceof ApiError && e.code === 'PROVIDER_ADAPTER_NOT_CONFIGURED'
                ? 'Credentials are saved, but this server has no live adapter for this provider yet, so the connection cannot be verified. Use the mock provider for testing.'
                : errorMessage(e),
          },
        })),
    });

  return (
    <>
      <PageHeader title="Integrations" description="Connect the channels and services your AI employees use." />
      <Notice className="mb-5" title="Test providers">
        Mock and fake providers simulate a connection for testing and are rejected when the server runs in production. Credentials are encrypted at rest and never shown again after saving.
      </Notice>
      {list.isLoading || meta.isLoading ? (
        <Card>
          <LoadingBlock rows={4} />
        </Card>
      ) : list.isError || meta.isError ? (
        <Card>
          <ErrorState error={list.error ?? meta.error} onRetry={() => (list.isError ? list.refetch() : meta.refetch())} />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {CHANNELS.map((def) => {
            const row = list.data?.find((i) => i.channel === def.channel);
            const result = row ? results[row.id] : undefined;
            const provider = def.providers.find((p) => p.value === row?.provider);
            return (
              <Card key={def.channel} className="flex flex-col p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="grid size-10 place-items-center rounded-lg bg-surface-2 text-muted">
                      <def.icon className="size-5" />
                    </span>
                    <div>
                      <p className="font-medium text-fg">{def.label}</p>
                      <p className="text-xs text-muted">{def.description}</p>
                    </div>
                  </div>
                  {row ? <StatusBadge status={row.status} /> : <Badge>Not connected</Badge>}
                </div>
                {row && (
                  <dl className="mt-4 grid grid-cols-2 gap-3 text-[13px]">
                    <div>
                      <dt className="text-xs text-muted">Provider</dt>
                      <dd className="mt-0.5 flex items-center gap-1.5 text-fg">
                        {provider?.label ?? humanize(row.provider)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted">Last checked</dt>
                      <dd className="mt-0.5 text-fg" title={formatDateTime(row.last_checked_at)}>
                        {row.last_checked_at ? relativeTime(row.last_checked_at) : 'Never'}
                      </dd>
                    </div>
                  </dl>
                )}
                {row?.last_error && (
                  <Notice tone="danger" className="mt-3">
                    {row.last_error}
                  </Notice>
                )}
                {result && (
                  <Notice tone={result.ok ? 'success' : 'warning'} className="mt-3">
                    {result.message}
                  </Notice>
                )}
                <div className="mt-auto flex flex-wrap gap-2 pt-4">
                  {can('tenant.manage') && (
                    <Button variant={row ? 'secondary' : 'primary'} size="sm" onClick={() => setEditing(def)}>
                      <Settings2 className="size-3.5" /> {row ? 'Configure' : 'Connect'}
                    </Button>
                  )}
                  {can('tenant.manage') && row && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => runTest(row.id)}
                      loading={test.isPending && test.variables === row.id}
                      disabled={row.status === 'disabled'}
                      title={row.status === 'disabled' ? 'Enable the integration before testing' : undefined}
                    >
                      <FlaskConical className="size-3.5" /> Test connection
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {editing && <ConfigureDialog def={editing} existing={list.data?.find((i) => i.channel === editing.channel)} onClose={() => setEditing(null)} />}
    </>
  );
}

function ConfigureDialog({ def, existing, onClose }: { def: ChannelDef; existing?: Integration; onClose: () => void }) {
  const [provider, setProvider] = useState(existing?.provider ?? def.providers[0].value);
  const [enabled, setEnabled] = useState(existing ? existing.status !== 'disabled' : true);
  const [credentials, setCredentials] = useState<KeyValue[]>([]);
  const [config, setConfig] = useState<KeyValue[]>(objectToRows(existing?.config));
  const [error, setError] = useState<string | null>(null);

  const save = useApiMutation({
    mutationFn: (body: Record<string, unknown>) => api<Integration>(`/integrations/${def.channel}`, { method: 'PUT', body }),
    invalidate: [qk.integrations],
    success: `${def.label} integration saved`,
    errorTitle: 'Could not save integration',
    onSuccess: onClose,
  });

  const submit = () => {
    setError(null);
    const duplicate = (rows: KeyValue[]) => {
      const names = rows.map((r) => r.key.trim()).filter(Boolean);
      return new Set(names).size !== names.length;
    };
    if (duplicate(credentials) || duplicate(config)) return setError('Field names must be unique.');
    if (credentials.some((r) => r.key.trim() && !r.value)) return setError('Credential values cannot be empty.');
    const creds = rowsToObject(credentials);
    // Credentials are write-only: omitting them keeps the stored ones. Config is replaced as a whole.
    save.mutate({ provider, enabled, config: rowsToObject(config), ...(Object.keys(creds).length ? { credentials: creds } : {}) });
  };

  const selected = def.providers.find((p) => p.value === provider);
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={`${existing ? 'Configure' : 'Connect'} ${def.label}`}
      description={def.description}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} loading={save.isPending}>Save</Button>
        </>
      }
    >
      <div className="space-y-5">
        {save.isError && <FormError message={errorMessage(save.error)} />}
        <FormError message={error} />
        <Field label="Provider">
          {(p) => (
            <Select {...p} value={provider} onChange={(e) => setProvider(e.target.value)}>
              {def.providers.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </Select>
          )}
        </Field>
        {selected && !selected.simulated && (
          <Notice tone="warning">Live {selected.label} delivery is not available on this server yet: settings are stored, but connection tests report that no adapter is configured.</Notice>
        )}
        <Switch label="Enabled" description="Disabled integrations are kept but not used." checked={enabled} onChange={setEnabled} />
        <div>
          <p className="text-[13px] font-medium text-fg">Credentials</p>
          <p className="mb-2 text-xs text-muted">
            {existing ? 'Stored credentials are never displayed. Leave empty to keep them; adding fields replaces all stored credentials.' : 'API keys or tokens for this provider (e.g. accountSid, authToken).'}
          </p>
          <KeyValueEditor rows={credentials} onChange={setCredentials} secret keyPlaceholder="Name" valuePlaceholder="Secret value" addLabel="Add credential" />
        </div>
        <div>
          <p className="text-[13px] font-medium text-fg">Settings</p>
          <p className="mb-2 text-xs text-muted">Non-secret configuration such as a phone number or calendar ID. Saved exactly as listed.</p>
          <KeyValueEditor rows={config} onChange={setConfig} keyPlaceholder="Setting" valuePlaceholder="Value" addLabel="Add setting" />
        </div>
      </div>
    </Dialog>
  );
}
