'use client';

import { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Archive, BookOpen, CheckCircle2, ChevronDown, Download, FileText, Globe, Plus, Search, Type, Upload } from 'lucide-react';
import { api, download, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { optionLabel, qk, useApiMutation, useOptions } from '@/lib/queries';
import { formatDate } from '@/lib/format';
import type { KnowledgeHit, KnowledgeSource } from '@/lib/types';
import { RequirePermission } from '@/components/shell/guards';
import { Badge, Card, CardBody, CardHeader, EmptyState, ErrorState, LoadingBlock, Notice, PageHeader, StatusBadge } from '@/components/ui/display';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Field, FormError, Input, Select, Textarea } from '@/components/ui/form';
import { Pagination, SearchInput, TD, TH, THead, TR, Table, Toolbar, usePagination } from '@/components/ui/table';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/components/ui/cn';

const MAX_BYTES = 500_000; // backend MAX_CONTENT for uploads
const UPLOAD_TYPES: Record<string, string> = {
  txt: 'text/plain',
  csv: 'text/csv',
  md: 'text/markdown',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
const invalidateKnowledge = [qk.knowledge, ['ai-employees'], qk.onboarding];

type AddMode = 'text' | 'upload' | 'paste' | 'website';

export default function KnowledgePage() {
  return (
    <RequirePermission perm="knowledge.read">
      <Knowledge />
    </RequirePermission>
  );
}

function Knowledge() {
  const { options } = useOptions();
  const SOURCE_TYPES = options?.knowledgeSourceTypes ?? [];
  const { can } = useAuth();
  const manage = can('knowledge.manage');
  const sources = useQuery({ queryKey: qk.knowledge, queryFn: () => api<KnowledgeSource[]>('/knowledge/sources') });
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [status, setStatus] = useState('active');
  const [mode, setMode] = useState<AddMode | null>(null);
  const [menu, setMenu] = useState(false);
  const [archiving, setArchiving] = useState<KnowledgeSource | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (sources.data ?? []).filter(
      (s) =>
        (!q || s.title.toLowerCase().includes(q)) &&
        (!type || s.source_type === type) &&
        (status === 'all' ? true : status === 'active' ? s.status !== 'archived' : status === 'unapproved' ? s.status !== 'approved' && s.status !== 'archived' : s.status === status),
    );
  }, [sources.data, search, type, status]);
  const pager = usePagination(filtered, 10);

  const approve = useApiMutation({
    mutationFn: (id: string) => api(`/knowledge/sources/${id}/approve`, { method: 'POST' }),
    invalidate: invalidateKnowledge,
    success: 'Source approved — the AI can now use it',
  });
  const archive = useApiMutation({
    mutationFn: (id: string) => api(`/knowledge/sources/${id}`, { method: 'DELETE' }),
    invalidate: invalidateKnowledge,
    success: 'Source archived',
  });

  const counts = useMemo(() => {
    const all = sources.data ?? [];
    return { approved: all.filter((s) => s.status === 'approved').length, chunks: all.filter((s) => s.status !== 'archived').reduce((n, s) => n + Number(s.chunk_count ?? 0), 0) };
  }, [sources.data]);

  return (
    <>
      <PageHeader
        title="Knowledge base"
        description="Content your AI employees use to answer questions. Only approved sources are searched."
        actions={
          manage && (
            <div className="relative">
              <Button onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-haspopup="menu">
                <Plus className="size-4" /> Add knowledge <ChevronDown className="size-3.5" />
              </Button>
              {menu && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} aria-hidden />
                  <div role="menu" className="absolute right-0 z-20 mt-1.5 w-64 rounded-lg border border-border bg-surface p-1 shadow-pop animate-pop-in">
                    {(
                      [
                        { m: 'upload', icon: Upload, label: 'Upload a file', hint: 'PDF, DOCX, TXT, CSV, Markdown' },
                        { m: 'text', icon: Type, label: 'Write content', hint: 'FAQ, policy or manual text' },
                        { m: 'paste', icon: FileText, label: 'Paste a document', hint: 'Plain text, Markdown or CSV' },
                        { m: 'website', icon: Globe, label: 'Import a web page', hint: 'Public HTTP(S) page' },
                      ] as const
                    ).map((o) => (
                      <button
                        key={o.m}
                        role="menuitem"
                        onClick={() => {
                          setMode(o.m);
                          setMenu(false);
                        }}
                        className="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-surface-2"
                      >
                        <o.icon className="mt-0.5 size-4 text-subtle" />
                        <span>
                          <span className="block text-[13px] font-medium text-fg">{o.label}</span>
                          <span className="block text-xs text-muted">{o.hint}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="min-w-0">
          <Toolbar>
            <SearchInput value={search} onChange={setSearch} placeholder="Search by title…" className="min-w-48 flex-1" />
            <Select aria-label="Filter by type" value={type} onChange={(e) => setType(e.target.value)} className="w-auto">
              <option value="">All types</option>
              {SOURCE_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </Select>
            <Select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-auto">
              <option value="active">Not archived</option>
              <option value="approved">Approved</option>
              <option value="unapproved">Awaiting approval</option>
              <option value="archived">Archived</option>
              <option value="all">All statuses</option>
            </Select>
          </Toolbar>
          {sources.isLoading ? (
            <LoadingBlock rows={5} />
          ) : sources.isError ? (
            <ErrorState error={sources.error} onRetry={() => sources.refetch()} />
          ) : !sources.data?.length ? (
            <EmptyState icon={BookOpen} title="No knowledge yet" description="Add your FAQs, policies and documents so your AI employees can answer accurately." action={manage && <Button onClick={() => setMode('upload')}>Upload a file</Button>} />
          ) : !filtered.length ? (
            <EmptyState icon={Search} title="No matching sources" description="Try a different search or filter." />
          ) : (
            <>
              <Table>
                <THead>
                  <TH>Title</TH>
                  <TH>Type</TH>
                  <TH>Status</TH>
                  <TH className="text-right">Chunks</TH>
                  <TH>Added</TH>
                  {manage && <TH className="text-right">Actions</TH>}
                </THead>
                <tbody>
                  {pager.items.map((s) => (
                    <TR key={s.id}>
                      <TD className="max-w-xs">
                        <p className="truncate font-medium" title={s.title}>
                          {s.title}
                        </p>
                      </TD>
                      <TD>
                        <Badge>{optionLabel(SOURCE_TYPES, s.source_type)}</Badge>
                      </TD>
                      <TD>
                        <StatusBadge status={s.status} />
                      </TD>
                      <TD className="text-right tabular-nums">{s.chunk_count}</TD>
                      <TD className="whitespace-nowrap text-muted">{formatDate(s.created_at)}</TD>
                      {manage && (
                        <TD className="text-right">
                          <div className="flex justify-end gap-1">
                            {s.status !== 'approved' && s.status !== 'archived' && (
                              <Button size="sm" variant="secondary" onClick={() => approve.mutate(s.id)} loading={approve.isPending && approve.variables === s.id}>
                                <CheckCircle2 className="size-3.5" /> Approve
                              </Button>
                            )}
                            {s.status !== 'archived' && (
                              <Button size="sm" variant="ghost" onClick={() => setArchiving(s)} aria-label={`Archive ${s.title}`}>
                                <Archive className="size-3.5" /> Archive
                              </Button>
                            )}
                          </div>
                        </TD>
                      )}
                    </TR>
                  ))}
                </tbody>
              </Table>
              <Pagination {...pager} />
            </>
          )}
          {sources.data && sources.data.length > 0 && (
            <p className="border-t border-border px-5 py-2.5 text-xs text-muted">
              {counts.approved} approved source{counts.approved === 1 ? '' : 's'} · {counts.chunks} searchable chunk{counts.chunks === 1 ? '' : 's'}
            </p>
          )}
        </Card>

        <TestSearch />
      </div>

      <TextSourceDialog open={mode === 'text'} onClose={() => setMode(null)} />
      <UploadDialog open={mode === 'upload'} onClose={() => setMode(null)} />
      <PasteDialog open={mode === 'paste'} onClose={() => setMode(null)} />
      <WebsiteDialog open={mode === 'website'} onClose={() => setMode(null)} />
      <ConfirmDialog
        open={!!archiving}
        onClose={() => setArchiving(null)}
        title="Archive this source?"
        description={
          <>
            <span className="font-medium text-fg">{archiving?.title}</span> will no longer be used to answer customers. Archived sources cannot be restored from the dashboard.
          </>
        }
        confirmLabel="Archive"
        onConfirm={() => archive.mutateAsync(archiving!.id)}
      />
    </>
  );
}

/* ---------------- Test search ---------------- */

function TestSearch() {
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  const results = useQuery({ queryKey: qk.knowledgeSearch(q), queryFn: () => api<KnowledgeHit[]>('/knowledge/test-search', { query: { q } }), enabled: !!q });
  const max = Math.max(...(results.data ?? []).map((r) => Number(r.rank)), 0.0001);
  return (
    <Card className="h-fit">
      <CardHeader title="Test search" description="See which passages the AI would retrieve for a question." />
      <CardBody className="space-y-4">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setQ(input.trim());
          }}
        >
          <Input aria-label="Search question" value={input} onChange={(e) => setInput(e.target.value)} placeholder="e.g. Do you have parking?" maxLength={500} />
          <Button type="submit" variant="secondary" disabled={!input.trim()} loading={results.isFetching} aria-label="Run search">
            <Search className="size-4" />
          </Button>
        </form>
        {!q ? (
          <p className="text-xs text-muted">Only approved, non-archived sources are searched.</p>
        ) : results.isLoading ? (
          <LoadingBlock rows={3} className="p-0" />
        ) : results.isError ? (
          <ErrorState error={results.error} onRetry={() => results.refetch()} className="py-4" />
        ) : !results.data?.length ? (
          <EmptyState icon={Search} title="No matching passages" description="Add or approve knowledge that covers this question." className="py-6" />
        ) : (
          <ol className="space-y-3">
            {results.data.map((r, i) => (
              <li key={r.id} className="rounded-lg border border-border p-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-medium text-fg">
                    {i + 1}. {r.citation ?? 'Untitled'}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5" title={`Relevance ${Number(r.rank).toFixed(3)}`}>
                    <span className="h-1 w-12 overflow-hidden rounded-full bg-surface-3">
                      <span className="block h-full bg-primary" style={{ width: `${(Number(r.rank) / max) * 100}%` }} />
                    </span>
                  </span>
                </div>
                <p className="line-clamp-4 text-xs leading-relaxed text-muted whitespace-pre-line">{r.content}</p>
              </li>
            ))}
          </ol>
        )}
      </CardBody>
    </Card>
  );
}

/* ---------------- Add dialogs ---------------- */

function useAddDialog<T>(path: string, success: string, onClose: () => void, opts?: { onSuccess?: (d: T) => void }) {
  const m = useApiMutation({
    mutationFn: (body: unknown) => api<T>(path, { method: 'POST', body }),
    invalidate: invalidateKnowledge,
    success,
    errorTitle: 'Could not add knowledge',
    onSuccess: (d) => {
      opts?.onSuccess?.(d);
      if (!opts?.onSuccess) onClose();
    },
  });
  return m;
}

const textSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(300),
  type: z.string().min(1, 'Choose a type'),
  content: z.string().trim().min(1, 'Content is required').max(500_000, 'Content is too long'),
  citation: z.string().trim().max(300).optional(),
});

function TextSourceDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { options } = useOptions();
  const form = useForm<z.infer<typeof textSchema>>({ resolver: zodResolver(textSchema), defaultValues: { title: '', type: 'faq', content: '', citation: '' } });
  const close = () => {
    form.reset();
    m.reset();
    onClose();
  };
  const m = useAddDialog('/knowledge/sources', 'Knowledge added and approved', close);
  const e = form.formState.errors;
  return (
    <Dialog
      open={open}
      onClose={close}
      size="lg"
      title="Write knowledge"
      description="Saved content is approved and searchable immediately."
      footer={
        <>
          <Button variant="secondary" onClick={close}>Cancel</Button>
          <Button type="submit" form="kb-text" loading={m.isPending}>Add knowledge</Button>
        </>
      }
    >
      <form id="kb-text" className="space-y-4" noValidate onSubmit={form.handleSubmit((v) => m.mutate({ ...v, citation: v.citation || undefined }))}>
        {m.isError && <FormError message={errorMessage(m.error)} />}
        <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
          <Field label="Title" error={e.title?.message} required>
            {(p) => <Input {...p} placeholder="Cancellation policy" {...form.register('title')} />}
          </Field>
          <Field label="Type">
            {(p) => (
              <Select {...p} {...form.register('type')}>
                {(options?.knowledgeSourceTypes ?? []).map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <Field label="Content" error={e.content?.message} required>
          {(p) => <Textarea {...p} rows={10} {...form.register('content')} />}
        </Field>
        <Field label="Citation label" hint="Shown with answers that use this content. Defaults to the title." error={e.citation?.message}>
          {(p) => <Input {...p} {...form.register('citation')} />}
        </Field>
      </form>
    </Dialog>
  );
}

function UploadDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploaded, setUploaded] = useState<{ id: string; file_name: string; chunkCount: number; storage_key?: string | null } | null>(null);
  const [drag, setDrag] = useState(false);
  const close = () => {
    setFile(null);
    setError(null);
    setUploaded(null);
    m.reset();
    onClose();
  };
  const m = useApiMutation({
    mutationFn: (f: File) => {
      const body = new FormData();
      body.append('file', f, f.name);
      return api<{ id: string; file_name: string; chunkCount: number; storage_key?: string | null }>('/knowledge/documents/upload', { method: 'POST', body });
    },
    invalidate: invalidateKnowledge,
    success: (d) => `${d.file_name} uploaded (${d.chunkCount} chunk${d.chunkCount === 1 ? '' : 's'})`,
    errorTitle: 'Upload failed',
    onSuccess: (d) => setUploaded(d),
  });

  const pick = (f: File | undefined) => {
    setError(null);
    setUploaded(null);
    m.reset();
    if (!f) return setFile(null);
    const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
    if (!UPLOAD_TYPES[ext]) return setError('Only PDF, DOCX, TXT, CSV and Markdown files are supported.');
    if (f.size === 0) return setError('The file is empty.');
    if (f.size > MAX_BYTES) return setError(`The file is ${(f.size / 1024).toFixed(0)} KB; the limit is ${MAX_BYTES / 1000} KB.`);
    setFile(f);
  };

  const submit = () => {
    if (!file) return;
    // Browsers often report an empty or generic type for .md/.csv; send the file with the type the backend expects.
    const ext = file.name.split('.').pop()!.toLowerCase();
    const typed = file.type === UPLOAD_TYPES[ext] ? file : new File([file], file.name, { type: UPLOAD_TYPES[ext] });
    m.mutate(typed);
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Upload a document"
      description="Text is extracted, split into chunks and approved automatically."
      footer={
        uploaded ? (
          <Button onClick={close}>Done</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={close} disabled={m.isPending}>Cancel</Button>
            <Button onClick={submit} disabled={!file} loading={m.isPending}>
              <Upload className="size-4" /> {m.isPending ? 'Uploading…' : 'Upload'}
            </Button>
          </>
        )
      }
    >
      {uploaded ? (
        <div className="space-y-3">
          <Notice tone="success" title={`${uploaded.file_name} is ready`}>
            {uploaded.chunkCount} chunk{uploaded.chunkCount === 1 ? '' : 's'} indexed and approved.
          </Notice>
          {uploaded.storage_key && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => download(`/knowledge/documents/${uploaded.id}/download`, uploaded.file_name).catch((e) => toast.error('Download failed', errorMessage(e)))}
            >
              <Download className="size-3.5" /> Download original
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {(error || m.isError) && <FormError message={error ?? errorMessage(m.error)} />}
          <button
            type="button"
            onClick={() => input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              pick(e.dataTransfer.files[0]);
            }}
            disabled={m.isPending}
            className={cn(
              'flex w-full flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors',
              drag ? 'border-primary bg-primary-soft' : 'border-border hover:border-border-strong hover:bg-surface-2/60',
            )}
          >
            <Upload className="mb-2 size-6 text-subtle" />
            {file ? (
              <>
                <span className="text-sm font-medium text-fg">{file.name}</span>
                <span className="mt-0.5 text-xs text-muted">{(file.size / 1024).toFixed(1)} KB · click to choose another</span>
              </>
            ) : (
              <>
                <span className="text-sm font-medium text-fg">Drop a file here or click to browse</span>
                <span className="mt-0.5 text-xs text-muted">PDF, DOCX, TXT, CSV or Markdown · up to 500 KB</span>
              </>
            )}
          </button>
          <input ref={input} type="file" className="sr-only" accept=".txt,.csv,.md,.pdf,.docx" onChange={(e) => pick(e.target.files?.[0])} aria-label="Choose file" />
        </div>
      )}
    </Dialog>
  );
}

const pasteSchema = z.object({
  fileName: z
    .string()
    .trim()
    .min(1, 'File name is required')
    .max(255)
    .refine((v) => !/[\\/]/.test(v) && !v.includes('..'), 'No slashes or ".."'),
  mimeType: z.enum(['text/plain', 'text/markdown', 'text/csv']),
  content: z.string().trim().min(1, 'Content is required').max(500_000, 'Content is too long'),
});

function PasteDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const form = useForm<z.infer<typeof pasteSchema>>({ resolver: zodResolver(pasteSchema), defaultValues: { fileName: '', mimeType: 'text/plain', content: '' } });
  const close = () => {
    form.reset();
    m.reset();
    onClose();
  };
  const m = useAddDialog('/knowledge/documents', 'Document added and approved', close);
  const e = form.formState.errors;
  return (
    <Dialog
      open={open}
      onClose={close}
      size="lg"
      title="Paste a document"
      description="Identical documents are rejected as duplicates."
      footer={
        <>
          <Button variant="secondary" onClick={close}>Cancel</Button>
          <Button type="submit" form="kb-paste" loading={m.isPending}>Add document</Button>
        </>
      }
    >
      <form id="kb-paste" className="space-y-4" noValidate onSubmit={form.handleSubmit((v) => m.mutate(v))}>
        {m.isError && <FormError message={errorMessage(m.error)} />}
        <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
          <Field label="File name" error={e.fileName?.message} required>
            {(p) => <Input {...p} placeholder="price-list.md" {...form.register('fileName')} />}
          </Field>
          <Field label="Format">
            {(p) => (
              <Select {...p} {...form.register('mimeType')}>
                <option value="text/plain">Plain text</option>
                <option value="text/markdown">Markdown</option>
                <option value="text/csv">CSV</option>
              </Select>
            )}
          </Field>
        </div>
        <Field label="Content" error={e.content?.message} required>
          {(p) => <Textarea {...p} rows={12} className="font-mono text-xs" {...form.register('content')} />}
        </Field>
      </form>
    </Dialog>
  );
}

const websiteSchema = z.object({
  url: z
    .string()
    .trim()
    .url('Enter a full URL, e.g. https://example.com/faq')
    .refine((v) => /^https?:\/\//i.test(v), 'Only HTTP(S) URLs are supported'),
});

function WebsiteDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const form = useForm<z.infer<typeof websiteSchema>>({ resolver: zodResolver(websiteSchema), defaultValues: { url: '' } });
  const close = () => {
    form.reset();
    m.reset();
    onClose();
  };
  const m = useAddDialog('/knowledge/websites', 'Web page imported and approved', close);
  return (
    <Dialog
      open={open}
      onClose={close}
      title="Import a web page"
      description="Fetches one public page (HTML or plain text, up to 2 MB) and indexes its text."
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={m.isPending}>Cancel</Button>
          <Button type="submit" form="kb-web" loading={m.isPending}>{m.isPending ? 'Importing…' : 'Import page'}</Button>
        </>
      }
    >
      <form id="kb-web" className="space-y-4" noValidate onSubmit={form.handleSubmit((v) => m.mutate(v))}>
        {m.isError && <FormError message={errorMessage(m.error)} />}
        <Field label="Page URL" error={form.formState.errors.url?.message} hint="Private, local and custom-port addresses are blocked. Linked pages are not crawled." required>
          {(p) => <Input {...p} type="url" placeholder="https://www.example.com/faq" {...form.register('url')} />}
        </Field>
      </form>
    </Dialog>
  );
}
