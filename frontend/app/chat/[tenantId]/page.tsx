'use client';

/**
 * Customer-facing website chat.
 *
 * Opened by a business's visitors (directly or inside an <iframe> on the business website):
 *   /chat/<tenantId>#key=<public key>&name=<business name>
 * The public key lives in the URL fragment so it is never sent to any server log. The page talks only to the
 * unauthenticated public-chat API: it opens a session with the key, then sends messages with the session token.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { Bot, Headset, Loader2, RotateCcw, Send } from 'lucide-react';
import { ApiError, api, errorMessage } from '@/lib/api';
import { cn } from '@/components/ui/cn';

type ChatSession = { sessionId: string; sessionToken: string; expiresAt: string };
type ChatMessage = { role: string; text: string; created_at?: string; pending?: boolean; failed?: boolean };
type ChatReply = { text: string; handover?: boolean };

const POLL_MS = 4000;
const storageKey = (tenantId: string) => `orbin_chat_session:${tenantId}`;

function readFragment() {
  if (typeof window === 'undefined') return { key: '', name: '' };
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  return { key: params.get('key') ?? '', name: params.get('name') ?? '' };
}

function loadSession(tenantId: string): ChatSession | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(storageKey(tenantId)) ?? 'null') as ChatSession | null;
    // Keep a one-minute margin so a message never races the expiry.
    return s && new Date(s.expiresAt).getTime() - 60_000 > Date.now() ? s : null;
  } catch {
    return null;
  }
}

export default function PublicChatPage() {
  const { tenantId } = useParams<{ tenantId: string }>();
  const [{ key, name }, setFragment] = useState({ key: '', name: '' });
  const [session, setSession] = useState<ChatSession | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [handover, setHandover] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [starting, setStarting] = useState(true);
  const [fatal, setFatal] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sync = () => setFragment(readFragment());
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  const headers = useMemo(() => (session ? { 'x-chat-session-token': session.sessionToken } : undefined), [session]);

  const fetchHistory = useCallback(async (s: ChatSession) => {
    const rows = await api<ChatMessage[]>(`/public/chat/sessions/${s.sessionId}/history`, { auth: false, headers: { 'x-chat-session-token': s.sessionToken } });
    return rows.filter((m) => m.role !== 'system');
  }, []);

  const start = useCallback(
    async (forceNew = false) => {
      if (!tenantId) return;
      setStarting(true);
      setFatal(null);
      setNotice(null);
      try {
        let s = forceNew ? null : loadSession(tenantId);
        if (s) {
          try {
            setMessages(await fetchHistory(s));
          } catch {
            s = null; // expired or revoked: open a new one below
          }
        }
        if (!s) {
          const { key: publicKey } = readFragment();
          if (!publicKey) {
            setFatal('This chat link is incomplete. Please use the chat link provided by the business.');
            return;
          }
          s = await api<ChatSession>('/public/chat/sessions', { method: 'POST', auth: false, headers: { 'x-public-key': publicKey }, body: { tenantId } });
          sessionStorage.setItem(storageKey(tenantId), JSON.stringify(s));
          setMessages([]);
          setHandover(false);
        }
        setSession(s);
      } catch (error) {
        setFatal(error instanceof ApiError && error.status === 401 ? 'Chat is not available right now. Please contact the business directly.' : errorMessage(error));
      } finally {
        setStarting(false);
      }
    },
    [tenantId, fetchHistory],
  );

  // One start at a time: a second mount (React Strict Mode runs effects twice) must not open a second
  // session — each one creates a conversation on the server.
  const starting$ = useRef<Promise<void> | null>(null);
  useEffect(() => {
    if (starting$.current) return;
    starting$.current = start().finally(() => {
      starting$.current = null;
    });
  }, [start]);

  // While a human is handling the conversation, staff replies arrive only through history: poll for them.
  useEffect(() => {
    if (!session || !handover) return;
    const id = setInterval(() => {
      fetchHistory(session)
        .then((rows) => setMessages((prev) => (rows.length >= prev.filter((m) => !m.pending && !m.failed).length ? rows : prev)))
        .catch(() => undefined);
    }, POLL_MS);
    return () => clearInterval(id);
  }, [session, handover, fetchHistory]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending]);

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || !session || sending) return;
    if (text.length > 4000) {
      setNotice('Messages can be at most 4000 characters.');
      return;
    }
    setDraft('');
    setNotice(null);
    setSending(true);
    setMessages((prev) => [...prev, { role: 'customer', text, pending: true }]);
    try {
      const reply = await api<ChatReply>(`/public/chat/sessions/${session.sessionId}/messages`, { method: 'POST', auth: false, headers, body: { text } });
      setMessages((prev) => [...prev.map((m) => (m.pending ? { ...m, pending: false } : m)), { role: reply.handover ? 'system' : 'ai', text: reply.text }]);
      if (reply.handover) setHandover(true);
    } catch (error) {
      setMessages((prev) => prev.map((m) => (m.pending ? { ...m, pending: false, failed: true } : m)));
      if (error instanceof ApiError && error.status === 401) {
        sessionStorage.removeItem(storageKey(tenantId));
        setNotice('Your chat session expired. Start a new conversation to continue.');
        setSession(null);
      } else if (error instanceof ApiError && error.status === 429) {
        setNotice('You are sending messages too quickly. Please wait a moment and try again.');
        setDraft(text);
      } else if (error instanceof ApiError && error.status === 409) {
        setNotice('This conversation has been closed. Start a new conversation to continue.');
      } else {
        setNotice(errorMessage(error));
        setDraft(text);
      }
    } finally {
      setSending(false);
    }
  }

  const title = name || 'Chat with us';

  return (
    <div className="flex h-dvh flex-col bg-bg">
      <header className="flex items-center gap-3 border-b border-border bg-surface px-4 py-3">
        <span className="grid size-9 place-items-center rounded-full bg-primary text-primary-fg" aria-hidden>
          <Bot className="size-4.5" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-semibold text-fg">{title}</h1>
          <p className="text-xs text-muted">{handover ? 'A team member will reply here' : 'Typically replies instantly'}</p>
        </div>
        {session && (
          <button type="button" onClick={() => void start(true)} className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted hover:bg-surface-2 hover:text-fg" title="Start a new conversation">
            <RotateCcw className="size-3.5" /> New chat
          </button>
        )}
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-5 scrollbar-thin" aria-live="polite">
        {starting ? (
          <div className="grid h-full place-items-center text-muted">
            <Loader2 className="size-5 animate-spin" aria-label="Connecting" />
          </div>
        ) : fatal ? (
          <div className="mx-auto mt-16 max-w-sm text-center">
            <p className="text-sm text-fg">{fatal}</p>
            {key && (
              <button type="button" onClick={() => void start(true)} className="mt-4 text-sm font-medium text-primary hover:underline">
                Try again
              </button>
            )}
          </div>
        ) : (
          <div className="mx-auto flex max-w-2xl flex-col gap-3">
            {messages.length === 0 && (
              <div className="mx-auto mt-10 max-w-xs text-center">
                <p className="text-sm font-medium text-fg">Hi there 👋</p>
                <p className="mt-1 text-sm text-muted">Ask a question, check prices or book an appointment.</p>
              </div>
            )}
            {messages.map((m, i) => (
              <Bubble key={i} message={m} />
            ))}
            {sending && (
              <div className="flex items-center gap-2 text-xs text-muted">
                <Loader2 className="size-3.5 animate-spin" aria-hidden /> Typing…
              </div>
            )}
            <div ref={endRef} />
          </div>
        )}
      </main>

      <footer className="border-t border-border bg-surface px-4 py-3">
        {notice && (
          <p className="mx-auto mb-2 max-w-2xl text-xs text-danger" role="alert">
            {notice}{' '}
            {!session && !starting && (
              <button type="button" className="font-medium underline" onClick={() => void start(true)}>
                Start new conversation
              </button>
            )}
          </p>
        )}
        <form onSubmit={send} className="mx-auto flex max-w-2xl items-end gap-2">
          <label htmlFor="chat-input" className="sr-only">
            Message
          </label>
          <textarea
            id="chat-input"
            rows={1}
            value={draft}
            maxLength={4000}
            disabled={!session || starting}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder={session ? 'Type your message…' : 'Chat unavailable'}
            className="max-h-32 min-h-10 flex-1 resize-none rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-fg outline-none placeholder:text-subtle focus:border-primary disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={!session || sending || !draft.trim()}
            className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-fg transition-colors hover:bg-primary-hover disabled:opacity-50"
            aria-label="Send message"
          >
            <Send className="size-4" />
          </button>
        </form>
        <p className="mx-auto mt-2 max-w-2xl text-center text-[11px] text-subtle">Powered by ORBIN AI · Replies may be generated by AI</p>
      </footer>
    </div>
  );
}

function Bubble({ message: m }: { message: ChatMessage }) {
  if (m.role === 'system')
    return <p className="mx-auto max-w-md rounded-full bg-surface-3 px-3 py-1 text-center text-xs text-muted">{m.text}</p>;
  const mine = m.role === 'customer' || m.role === 'user';
  const staff = m.role === 'staff';
  return (
    <div className={cn('flex gap-2', mine ? 'justify-end' : 'justify-start')}>
      {!mine && (
        <span className={cn('mt-auto grid size-7 shrink-0 place-items-center rounded-full', staff ? 'bg-primary text-primary-fg' : 'bg-primary-soft text-primary-soft-fg')} aria-hidden>
          {staff ? <Headset className="size-3.5" /> : <Bot className="size-3.5" />}
        </span>
      )}
      <div className={cn('max-w-[80%]', mine && 'text-right')}>
        <div
          className={cn(
            'inline-block whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-left text-sm',
            mine ? 'rounded-br-md bg-primary text-primary-fg' : 'rounded-bl-md border border-border bg-surface text-fg',
            m.pending && 'opacity-70',
            m.failed && 'border border-danger',
          )}
        >
          {m.text}
        </div>
        {m.failed && <p className="mt-1 text-[11px] text-danger">Not sent</p>}
        {!mine && <p className="mt-1 text-[11px] text-subtle">{staff ? 'Team' : 'Assistant'}</p>}
      </div>
    </div>
  );
}
