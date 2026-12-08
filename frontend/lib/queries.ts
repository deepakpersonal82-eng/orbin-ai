'use client';

import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { api, errorMessage } from './api';
import { useAuth } from './auth';
import { useToast } from '@/components/ui/toast';
import type { AiEmployee, Customer, MetaOption, MetaOptions, Service, StaffMember, Tenant, Onboarding } from './types';

/** Central query keys so mutations invalidate exactly the caches they affect. */
export const qk = {
  me: ['auth', 'me'] as const,
  sessions: ['auth', 'sessions'] as const,
  tenant: ['tenant'] as const,
  onboarding: ['tenant', 'onboarding'] as const,
  categories: ['business-categories'] as const,
  services: ['services'] as const,
  faqs: ['faqs'] as const,
  policies: ['policies'] as const,
  hours: ['hours'] as const,
  holidays: ['holidays'] as const,
  staff: ['staff'] as const,
  staffAvailability: (id: string) => ['staff', id, 'availability'] as const,
  staffTimeOff: (id: string) => ['staff', id, 'time-off'] as const,
  aiEmployees: ['ai-employees'] as const,
  aiEmployee: (id: string) => ['ai-employees', id] as const,
  aiProgress: (id: string) => ['ai-employees', id, 'progress'] as const,
  knowledge: ['knowledge', 'sources'] as const,
  knowledgeSearch: (q: string) => ['knowledge', 'search', q] as const,
  customers: ['customers'] as const,
  customerTags: ['customer-tags'] as const,
  customer: (id: string) => ['customers', id] as const,
  customerNotes: (id: string) => ['customers', id, 'notes'] as const,
  customerConsents: (id: string) => ['customers', id, 'consents'] as const,
  customerCallbacks: (id: string) => ['customers', id, 'callbacks'] as const,
  // The unfiltered list and each stage filter need distinct keys: sharing one would let the
  // disabled stage query's fetcher (GET /leads?stage=all, rejected by the API) run on refetch.
  leads: (stage?: string) => (stage === undefined ? (['leads', 'all'] as const) : (['leads', 'stage', stage] as const)),
  conversations: ['conversations'] as const,
  messages: (id: string) => ['conversations', id, 'messages'] as const,
  appointments: (from?: string, to?: string) => ['appointments', from ?? '', to ?? ''] as const,
  appointmentSettings: ['appointments', 'settings'] as const,
  appointmentEvents: (id: string) => ['appointments', id, 'events'] as const,
  appointmentReminders: (id: string) => ['appointments', id, 'reminders'] as const,
  availability: (serviceId: string, date: string, staffId?: string) => ['appointments', 'availability', serviceId, date, staffId ?? ''] as const,
  overview: (from?: string, to?: string) => ['analytics', 'overview', from ?? '', to ?? ''] as const,
  trends: (from?: string, to?: string) => ['analytics', 'trends', from ?? '', to ?? ''] as const,
  integrations: ['integrations'] as const,
  plans: ['plans'] as const,
  subscription: ['subscription'] as const,
  limits: ['subscription', 'limits'] as const,
  usage: ['usage'] as const,
  invoices: ['invoices'] as const,
  notifications: ['notifications'] as const,
  unread: ['notifications', 'unread'] as const,
  audit: (limit: number) => ['audit', limit] as const,
  questionnaire: ['questionnaires'] as const,
};

/**
 * useMutation wrapper: shows a success/error toast and invalidates the given query keys on success.
 */
export function useApiMutation<TVars = void, TData = unknown>({
  mutationFn,
  invalidate = [],
  success,
  onSuccess,
  errorTitle = 'Action failed',
}: {
  mutationFn: (vars: TVars) => Promise<TData>;
  invalidate?: QueryKey[];
  success?: string | ((data: TData, vars: TVars) => string | undefined);
  onSuccess?: (data: TData, vars: TVars) => void;
  errorTitle?: string;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation<TData, Error, TVars>({
    mutationFn,
    onSuccess: async (data, vars) => {
      await Promise.all(invalidate.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
      const message = typeof success === 'function' ? success(data, vars) : success;
      if (message) toast.success(message);
      onSuccess?.(data, vars);
    },
    onError: (error) => toast.error(errorTitle, errorMessage(error)),
  });
}

/**
 * The backend's fixed lists (lead stages, statuses, providers, AI tools…) with their labels. They change only with a
 * deploy, so they are fetched once per session. `label(list, value)` falls back to the raw value while loading.
 */
export function useOptions() {
  const { signedIn } = useAuth();
  const query = useQuery({ queryKey: ['meta', 'options'], queryFn: () => api<MetaOptions>('/meta/options'), enabled: signedIn, staleTime: Infinity, gcTime: Infinity });
  return { ...query, options: query.data };
}

export function optionLabel(list: MetaOption[] | undefined, value: string | null | undefined) {
  if (!value) return '';
  return list?.find((o) => o.value === value)?.label ?? value.replace(/_/g, ' ').replace(/^w/, (c) => c.toUpperCase());
}

/* Shared lookups used across several pages. Each is gated by the permission its endpoint requires. */

export function useTenant() {
  const { can } = useAuth();
  return useQuery({ queryKey: qk.tenant, queryFn: () => api<Tenant>('/tenant'), enabled: can('tenant.read') });
}

export function useOnboarding() {
  const { can } = useAuth();
  return useQuery({ queryKey: qk.onboarding, queryFn: () => api<Onboarding>('/tenant/onboarding'), enabled: can('tenant.read') });
}

export function useServices() {
  const { can } = useAuth();
  return useQuery({ queryKey: qk.services, queryFn: () => api<Service[]>('/services'), enabled: can('services.read') });
}

export function useStaff() {
  const { can } = useAuth();
  return useQuery({ queryKey: qk.staff, queryFn: () => api<StaffMember[]>('/staff'), enabled: can('staff.read') });
}

export function useCustomers() {
  const { can } = useAuth();
  return useQuery({ queryKey: qk.customers, queryFn: () => api<Customer[]>('/customers'), enabled: can('customers.read.all') });
}

export function useAiEmployees() {
  const { can } = useAuth();
  return useQuery({ queryKey: qk.aiEmployees, queryFn: () => api<AiEmployee[]>('/ai-employees'), enabled: can('ai.read') });
}

/** Lookup maps for showing names instead of ids. */
export function useLookups() {
  const services = useServices();
  const staff = useStaff();
  const customers = useCustomers();
  const serviceName = (id: string | null | undefined) => (id ? (services.data?.find((s) => s.id === id)?.name ?? 'Unknown service') : '—');
  const staffName = (id: string | null | undefined) => (id ? (staff.data?.find((s) => s.id === id)?.display_name ?? 'Unknown staff') : 'Any staff');
  const customerName = (id: string | null | undefined) => {
    if (!id) return '—';
    const c = customers.data?.find((x) => x.id === id);
    return c ? c.name || c.email || c.phone || 'Unnamed customer' : 'Unknown customer';
  };
  /** Staff profiles linked to a user account, for "assign to" pickers (the API expects a user id). */
  const assignable = (staff.data ?? []).filter((s) => s.user_id);
  const userName = (userId: string | null | undefined) => {
    if (!userId) return 'Unassigned';
    const s = staff.data?.find((x) => x.user_id === userId);
    return s ? s.display_name || s.email || 'Team member' : 'Team member';
  };
  return { services, staff, customers, serviceName, staffName, customerName, assignable, userName };
}

export function customerLabel(c: Pick<Customer, 'name' | 'email' | 'phone'>) {
  return c.name || c.email || c.phone || 'Unnamed customer';
}
