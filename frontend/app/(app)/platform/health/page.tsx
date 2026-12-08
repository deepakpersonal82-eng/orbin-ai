'use client';

import { useQuery } from '@tanstack/react-query';
import { Activity, Clock, Cpu, Database, RefreshCw } from 'lucide-react';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { PlatformHealth } from '@/lib/types';
import { PlatformGate } from '@/components/platform/platform-gate';
import { pk } from '@/components/platform/keys';
import { Card, CardBody, CardHeader, DescriptionList, ErrorState, LoadingBlock, PageHeader, Stat, StatusBadge } from '@/components/ui/display';
import { Button } from '@/components/ui/button';

export default function PlatformHealthPage() {
  return (
    <PlatformGate title="System health">
      <Health />
    </PlatformGate>
  );
}

const mb = (bytes: number) => `${Math.round(bytes / 1048576)} MB`;
function uptime(seconds: number) {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m ${seconds % 60}s`;
}

function Health() {
  const health = useQuery({ queryKey: pk.health, queryFn: () => api<PlatformHealth>('/platform/health/metrics'), refetchInterval: 15_000 });
  const h = health.data;

  return (
    <>
      <PageHeader
        title="System health"
        description="Live status of this API instance and its database. Refreshes every 15 seconds."
        actions={
          <Button variant="secondary" onClick={() => health.refetch()} loading={health.isFetching}>
            <RefreshCw className="size-4" /> Refresh
          </Button>
        }
      />
      {health.isLoading ? (
        <LoadingBlock rows={6} />
      ) : health.isError ? (
        <ErrorState error={health.error} onRetry={() => health.refetch()} />
      ) : h ? (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Stat label="API status" value={<StatusBadge status={h.status === 'ok' ? 'active' : 'failed'} label={h.status === 'ok' ? 'Operational' : 'Degraded'} />} icon={Activity} />
            <Stat label="Database" value={<StatusBadge status={h.database === 'ok' ? 'active' : 'failed'} label={h.database === 'ok' ? 'Connected' : 'Unavailable'} />} icon={Database} hint={`${h.databaseLatencyMs} ms round trip`} />
            <Stat label="Uptime" value={uptime(h.uptimeSeconds)} icon={Clock} hint={`Node ${h.nodeVersion}`} />
            <Stat label="Memory (RSS)" value={mb(h.memory.rss)} icon={Cpu} hint={`Heap ${mb(h.memory.heapUsed)} of ${mb(h.memory.heapTotal)}`} />
          </div>
          <Card>
            <CardHeader title="Database connection pool" />
            <CardBody>
              <DescriptionList
                items={[
                  { label: 'Open connections', value: h.pool.total },
                  { label: 'Idle', value: h.pool.idle },
                  { label: 'Waiting requests', value: h.pool.waiting },
                  { label: 'Pool size limit', value: h.pool.max },
                  { label: 'Last checked', value: formatDateTime(h.timestamp) },
                ]}
              />
            </CardBody>
          </Card>
        </div>
      ) : null}
    </>
  );
}
