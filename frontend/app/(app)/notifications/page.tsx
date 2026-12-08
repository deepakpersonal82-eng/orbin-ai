'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { api, humanize } from '@/lib/api';
import { qk, useApiMutation } from '@/lib/queries';
import { formatDateTime, relativeTime } from '@/lib/format';
import type { Notification } from '@/lib/types';
import { RequirePermission } from '@/components/shell/guards';
import { Badge, Card, EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/ui/display';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/tabs';
import { Pagination, Toolbar, usePagination } from '@/components/ui/table';
import { cn } from '@/components/ui/cn';

export default function NotificationsPage() {
  return (
    <RequirePermission perm="notifications.read">
      <Notifications />
    </RequirePermission>
  );
}

function Notifications() {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const list = useQuery({ queryKey: qk.notifications, queryFn: () => api<Notification[]>('/notifications') });
  const markRead = useApiMutation<string | undefined>({
    mutationFn: (id) => api('/notifications/read', { method: 'POST', query: { id } }),
    invalidate: [qk.notifications, qk.unread],
    success: (_d, id) => (id ? undefined : 'All notifications marked as read'),
    errorTitle: 'Could not update notifications',
  });

  const items = useMemo(() => (list.data ?? []).filter((n) => filter === 'all' || !n.read_at), [list.data, filter]);
  const unreadCount = (list.data ?? []).filter((n) => !n.read_at).length;
  const page = usePagination(items, 15);

  return (
    <>
      <PageHeader
        title="Notifications"
        description="Updates about your workspace, addressed to you. The 100 most recent are shown."
        actions={
          <Button variant="secondary" onClick={() => markRead.mutate(undefined)} disabled={!unreadCount} loading={markRead.isPending && markRead.variables === undefined}>
            <CheckCheck className="size-4" /> Mark all as read
          </Button>
        }
      />
      <Card>
        <Toolbar>
          <Segmented
            label="Filter notifications"
            value={filter}
            onChange={(v) => {
              setFilter(v);
              page.setPage(1);
            }}
            options={[
              { value: 'all', label: `All (${list.data?.length ?? 0})` },
              { value: 'unread', label: `Unread (${unreadCount})` },
            ]}
          />
        </Toolbar>
        {list.isLoading ? (
          <LoadingBlock rows={5} />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState icon={Bell} title={filter === 'unread' ? 'You’re all caught up' : 'No notifications yet'} description={filter === 'unread' ? 'There are no unread notifications.' : 'Notifications about handovers, bookings and your workspace will appear here.'} />
        ) : (
          <>
            <ul className="divide-y divide-border">
              {page.items.map((n) => {
                const unread = !n.read_at;
                return (
                  <li key={n.id} className={cn('flex items-start gap-3 px-5 py-4', unread && 'bg-primary-soft/25')}>
                    <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', unread ? 'bg-primary' : 'bg-transparent')} aria-hidden />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className={cn('text-sm text-fg', unread && 'font-semibold')}>{n.title || humanize(String(n.type ?? 'Notification'))}</p>
                        {n.type && <Badge>{humanize(String(n.type))}</Badge>}
                        {unread && <span className="sr-only">Unread</span>}
                      </div>
                      {n.body && <p className="mt-0.5 text-[13px] whitespace-pre-line text-muted">{n.body}</p>}
                      <p className="mt-1 text-xs text-subtle" title={formatDateTime(n.created_at)}>
                        {relativeTime(n.created_at)}
                      </p>
                    </div>
                    {unread && (
                      <Button variant="ghost" size="sm" onClick={() => markRead.mutate(n.id)} loading={markRead.isPending && markRead.variables === n.id}>
                        Mark read
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
            <Pagination {...page} />
          </>
        )}
      </Card>
    </>
  );
}
