'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Bot, Headset, Lock, MessagesSquare, Send, Undo2, User } from 'lucide-react';
import { api, errorMessage, humanize } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { qk, useApiMutation, useLookups } from '@/lib/queries';
import { formatDateTime, formatTime, relativeTime } from '@/lib/format';
import type { Conversation, Message } from '@/lib/types';
import { RequirePermission } from '@/components/shell/guards';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, ErrorState, LoadingBlock, PageHeader, StatusBadge } from '@/components/ui/display';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Select, Textarea } from '@/components/ui/form';
import { SearchInput } from '@/components/ui/table';
import { cn } from '@/components/ui/cn';
import { AssignSelect } from '@/components/crm/assign-select';

type StatusFilter = 'all' | 'ai_handling' | 'human_handover' | 'closed';
/** The unpaged endpoint returns at most this many messages (the most recent ones). */
/** Newest messages polled for the open thread; older ones load on demand with the cursor. */
const PAGE_SIZE = 50;
type MessagePage = { messages: Message[]; nextCursor: string | null };

export default function ConversationsPage() {
  return (
    <RequirePermission perm="conversations.read.all">
      <Suspense fallback={<Card><LoadingBlock rows={6} /></Card>}>
        <Inbox />
      </Suspense>
    </RequirePermission>
  );
}

function Inbox() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const selectedId = params.get('id');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const { customerName } = useLookups();

  // Live updates: the backend's SSE stream requires a bearer header, which EventSource cannot send, so the inbox polls.
  const list = useQuery({ queryKey: qk.conversations, queryFn: () => api<Conversation[]>('/conversations'), refetchInterval: 5000 });

  const label = (c: Conversation) => (c.customer_id ? customerName(c.customer_id) : 'Website visitor');
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (list.data ?? []).filter((c) => (status === 'all' || c.status === status) && (!q || label(c).toLowerCase().includes(q) || c.channel.includes(q)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list.data, status, search, customerName]);
  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of list.data ?? []) m[c.status] = (m[c.status] ?? 0) + 1;
    return m;
  }, [list.data]);
  const selected = list.data?.find((c) => c.id === selectedId);
  const select = (id: string | null) => router.replace(id ? `${pathname}?id=${id}` : pathname, { scroll: false });

  return (
    <>
      <PageHeader title="Conversations" description="Monitor AI conversations and step in when a customer needs a person. Updates every few seconds." />
      <Card className="flex h-[calc(100dvh-13rem)] min-h-[520px] overflow-hidden">
        {/* List */}
        <div className={cn('flex w-full flex-col border-border lg:w-[340px] lg:shrink-0 lg:border-r', selectedId && 'hidden lg:flex')}>
          <div className="space-y-2 border-b border-border p-3">
            <SearchInput value={search} onChange={setSearch} placeholder="Search by customer" />
            <Select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
              <option value="all">All conversations ({list.data?.length ?? 0})</option>
              <option value="human_handover">Needs a human ({counts.human_handover ?? 0})</option>
              <option value="ai_handling">AI handling ({counts.ai_handling ?? 0})</option>
              <option value="closed">Closed ({counts.closed ?? 0})</option>
            </Select>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
            {list.isLoading ? (
              <LoadingBlock rows={5} />
            ) : list.isError ? (
              <ErrorState error={list.error} onRetry={() => list.refetch()} />
            ) : rows.length === 0 ? (
              <EmptyState icon={MessagesSquare} title={list.data?.length ? 'No matching conversations' : 'No conversations yet'} description={list.data?.length ? undefined : 'Website chats handled by your AI employee appear here.'} />
            ) : (
              <ul>
                {rows.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => select(c.id)}
                      aria-current={c.id === selectedId ? 'true' : undefined}
                      className={cn('flex w-full items-start gap-3 border-b border-border px-4 py-3 text-left transition-colors hover:bg-surface-2/70', c.id === selectedId && 'bg-primary-soft/60 hover:bg-primary-soft/60')}
                    >
                      <span className={cn('mt-0.5 grid size-8 shrink-0 place-items-center rounded-full', c.status === 'human_handover' ? 'bg-warning-soft text-warning-soft-fg' : 'bg-surface-2 text-muted')}>
                        {c.status === 'human_handover' ? <Headset className="size-4" /> : <User className="size-4" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-medium text-fg">{label(c)}</span>
                          <span className="shrink-0 text-[11px] text-subtle">{relativeTime(c.updated_at)}</span>
                        </span>
                        <span className="mt-1 flex items-center gap-2">
                          <StatusBadge status={c.status} />
                          <span className="truncate text-xs text-muted">{humanize(c.channel)}</span>
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        {/* Thread */}
        <div className={cn('min-w-0 flex-1 flex-col', selectedId ? 'flex' : 'hidden lg:flex')}>
          {!selectedId ? (
            <EmptyState icon={MessagesSquare} title="Select a conversation" description="Choose a conversation to read the transcript and reply." className="m-auto" />
          ) : list.isLoading ? (
            <LoadingBlock rows={6} />
          ) : !selected ? (
            <div className="m-auto text-center">
              <EmptyState title="Conversation not found" description="It may be older than the 200 most recent conversations." />
              <Button variant="secondary" onClick={() => select(null)}>
                Back to inbox
              </Button>
            </div>
          ) : (
            <Thread key={selected.id} conversation={selected} title={label(selected)} onBack={() => select(null)} />
          )}
        </div>
      </Card>
    </>
  );
}

function Thread({ conversation, title, onBack }: { conversation: Conversation; title: string; onBack: () => void }) {
  const { can } = useAuth();
  const canReply = can('conversations.reply');
  const closed = conversation.status === 'closed';
  const id = conversation.id;
  const [text, setText] = useState('');
  const [confirmTakeover, setConfirmTakeover] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  // The newest page is polled; earlier pages are fetched with the cursor and kept until the thread changes.
  const queryClient = useQueryClient();
  const [older, setOlder] = useState<{ messages: Message[]; cursor: string | null } | null>(null);
  const latest = useQuery({
    queryKey: qk.messages(id),
    queryFn: async () => {
      const previous = queryClient.getQueryData<MessagePage>(qk.messages(id));
      const page = await api<MessagePage>(`/conversations/${id}/messages`, { query: { limit: PAGE_SIZE } });
      // Once earlier pages are loaded, the polled window slides forward as new messages arrive. Keep the messages
      // that slide out of it, otherwise they would be in neither the latest window nor the earlier pages.
      if (previous?.messages.length)
        setOlder((prev) => {
          if (!prev) return prev;
          const known = new Set(prev.messages.map((m) => m.id));
          const kept = previous.messages.filter((m) => !known.has(m.id));
          return kept.length ? { ...prev, messages: [...prev.messages, ...kept] } : prev;
        });
      return page;
    },
    refetchInterval: 4000,
  });
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const cursor = older ? older.cursor : (latest.data?.nextCursor ?? null);
  const messages = useMemo(() => {
    const seen = new Set<string>();
    return [...(older?.messages ?? []), ...(latest.data?.messages ?? [])].filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)));
  }, [older, latest.data]);

  const loadEarlier = async () => {
    if (!cursor) return;
    const el = scroller.current;
    const fromBottom = el ? el.scrollHeight - el.scrollTop : 0;
    setLoadingOlder(true);
    setOlderError(null);
    try {
      const page = await api<MessagePage>(`/conversations/${id}/messages`, { query: { limit: PAGE_SIZE, before: cursor } });
      stickToBottom.current = false;
      setOlder((prev) => ({ messages: [...page.messages, ...(prev?.messages ?? [])], cursor: page.nextCursor }));
      // Keep the reader's position after prepending.
      requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - fromBottom;
      });
    } catch (e) {
      setOlderError(errorMessage(e, 'Could not load earlier messages'));
    } finally {
      setLoadingOlder(false);
    }
  };

  const newestId = messages.at(-1)?.id;
  useEffect(() => {
    const el = scroller.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [newestId]);

  const reply = useApiMutation({
    mutationFn: (body: string) => api<Message>(`/conversations/${id}/messages`, { method: 'POST', body: { text: body } }),
    invalidate: [qk.messages(id), qk.conversations],
    errorTitle: 'Message not sent',
    onSuccess: () => {
      setText('');
      stickToBottom.current = true;
    },
  });
  const handover = useApiMutation({
    mutationFn: () => api(`/conversations/${id}/handover`, { method: 'POST' }),
    invalidate: [qk.conversations],
    success: 'You are now handling this conversation',
  });
  const returnToAi = useApiMutation({
    mutationFn: () => api(`/conversations/${id}/return-to-ai`, { method: 'POST' }),
    invalidate: [qk.conversations],
    success: 'Conversation returned to the AI',
  });
  const assign = useApiMutation({
    mutationFn: (userId: string | null) => api(`/conversations/${id}/assignment`, { method: 'PATCH', body: { userId } }),
    invalidate: [qk.conversations],
    success: (_d, userId) => (userId ? 'Conversation assigned' : 'Conversation unassigned'),
  });

  const send = () => {
    const body = text.trim();
    if (!body || body.length > 5000) return;
    reply.mutate(body);
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
        <Button variant="ghost" size="icon-sm" className="lg:hidden" onClick={onBack} aria-label="Back to conversations">
          <ArrowLeft className="size-4" />
        </Button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {conversation.customer_id ? (
              <Link href={`/customers/${conversation.customer_id}`} className="truncate text-sm font-semibold hover:underline">
                {title}
              </Link>
            ) : (
              <p className="truncate text-sm font-semibold">{title}</p>
            )}
            <StatusBadge status={conversation.status} />
          </div>
          <p className="text-xs text-muted">
            {humanize(conversation.channel)} · started {formatDateTime(conversation.created_at)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AssignSelect className="h-8 w-40 text-xs" value={conversation.assigned_to} disabled={!canReply || assign.isPending} onChange={(v) => assign.mutate(v)} label="Assign conversation" />
          {canReply && conversation.status === 'ai_handling' && (
            <Button size="sm" variant="secondary" onClick={() => setConfirmTakeover(true)}>
              <Headset className="size-3.5" /> Take over
            </Button>
          )}
          {canReply && conversation.status === 'human_handover' && (
            <Button size="sm" variant="secondary" loading={returnToAi.isPending} onClick={() => returnToAi.mutate()}>
              <Undo2 className="size-3.5" /> Return to AI
            </Button>
          )}
        </div>
      </div>

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-surface-2/40 px-4 py-4 scrollbar-thin"
        aria-live="polite"
      >
        {latest.isLoading ? (
          <LoadingBlock rows={4} />
        ) : latest.isError ? (
          <ErrorState error={latest.error} onRetry={() => latest.refetch()} />
        ) : messages.length === 0 ? (
          <EmptyState icon={MessagesSquare} title="No messages yet" />
        ) : (
          <>
            {cursor && (
              <div className="flex flex-col items-center gap-1">
                <Button variant="secondary" size="sm" onClick={loadEarlier} loading={loadingOlder}>
                  Load earlier messages
                </Button>
                {olderError && <p className="text-xs text-danger" role="alert">{olderError}</p>}
              </div>
            )}
            {messages.map((m) => (
              <MessageBubble key={m.id} message={m} />
            ))}
          </>
        )}
      </div>

      <div className="border-t border-border bg-surface p-3">
        {closed ? (
          <p className="flex items-center justify-center gap-2 py-2 text-[13px] text-muted">
            <Lock className="size-3.5" /> This conversation is closed.
          </p>
        ) : !canReply ? (
          <p className="py-2 text-center text-[13px] text-muted">You have read-only access to conversations.</p>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            {conversation.status === 'ai_handling' && <p className="mb-2 text-xs text-muted">Sending a reply takes this conversation over from the AI.</p>}
            <div className="flex items-end gap-2">
              <Textarea
                aria-label="Reply"
                rows={2}
                value={text}
                maxLength={5000}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder="Write a reply… (Enter to send, Shift+Enter for a new line)"
                className="min-h-[44px] resize-none"
              />
              <Button type="submit" size="icon" loading={reply.isPending} disabled={!text.trim()} aria-label="Send reply">
                {!reply.isPending && <Send className="size-4" />}
              </Button>
            </div>
          </form>
        )}
      </div>

      <ConfirmDialog
        open={confirmTakeover}
        onClose={() => setConfirmTakeover(false)}
        onConfirm={() => handover.mutateAsync()}
        tone="primary"
        title="Take over this conversation?"
        description="The AI will stop replying until you return the conversation to it."
        confirmLabel="Take over"
      />
    </>
  );
}

function citationList(citations: unknown): string[] {
  if (!Array.isArray(citations)) return [];
  return citations
    .map((c) => (typeof c === 'string' ? c : c && typeof c === 'object' ? String((c as { label?: unknown }).label ?? (c as { citation?: unknown }).citation ?? (c as { title?: unknown }).title ?? '') : ''))
    .filter(Boolean);
}

function MessageBubble({ message }: { message: Message }) {
  const role = message.role;
  if (role === 'system')
    return (
      <p className="mx-auto max-w-md rounded-full bg-surface-3 px-3 py-1 text-center text-xs text-muted" title={formatDateTime(message.created_at)}>
        {message.text}
      </p>
    );
  // Customer messages are stored with role 'customer' (public chat); 'user' is accepted for older rows.
  const customer = role === 'customer' || role === 'user';
  const staff = role === 'staff';
  const citations = citationList(message.citations);
  return (
    <div className={cn('flex gap-2', customer ? 'justify-start' : 'justify-end')}>
      {customer && (
        <span className="mt-auto grid size-7 shrink-0 place-items-center rounded-full bg-surface-3 text-muted" aria-hidden>
          <User className="size-3.5" />
        </span>
      )}
      <div className={cn('max-w-[78%]', !customer && 'items-end text-right')}>
        <div
          className={cn(
            'inline-block rounded-2xl px-3.5 py-2 text-left text-sm whitespace-pre-wrap break-words',
            customer && 'rounded-bl-md border border-border bg-surface text-fg',
            !customer && !staff && 'rounded-br-md bg-primary-soft text-fg',
            staff && 'rounded-br-md bg-primary text-primary-fg',
          )}
        >
          {message.text}
        </div>
        {citations.length > 0 && (
          <div className="mt-1 flex flex-wrap justify-end gap-1">
            {citations.slice(0, 4).map((c, i) => (
              <span key={i} className="rounded border border-border bg-surface px-1.5 py-0.5 text-[10px] text-muted" title={c}>
                {c.length > 40 ? `${c.slice(0, 40)}…` : c}
              </span>
            ))}
          </div>
        )}
        <p className="mt-1 text-[11px] text-subtle">
          {customer ? 'Customer' : staff ? 'Team' : 'AI'} · <time dateTime={message.created_at} title={formatDateTime(message.created_at)}>{formatTime(message.created_at)}</time>
        </p>
      </div>
      {!customer && (
        <span className={cn('mt-auto grid size-7 shrink-0 place-items-center rounded-full', staff ? 'bg-primary text-primary-fg' : 'bg-primary-soft text-primary-soft-fg')} aria-hidden>
          {staff ? <Headset className="size-3.5" /> : <Bot className="size-3.5" />}
        </span>
      )}
    </div>
  );
}
