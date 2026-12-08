import {
  BarChart3,
  Bell,
  Activity,
  ClipboardCheck,
  ClipboardList,
  BookOpen,
  Bot,
  Building2,
  CalendarDays,
  CreditCard,
  LayoutDashboard,
  ListChecks,
  MessagesSquare,
  Plug,
  Rocket,
  ScrollText,
  Settings,
  Tags,
  ShieldCheck,
  Target,
  Users,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Every permission required to see the item (matches the backend endpoint guard). */
  perm?: string[];
  /** Shown only to platform-operator roles (platform-api audience). */
  platformOnly?: boolean;
  /** Hidden for platform-operator roles (their tokens cannot call tenant endpoints). */
  tenantOnly?: boolean;
  /** Active only on this exact path (not on its sub-pages). */
  exact?: boolean;
};

export type NavGroup = { label: string; items: NavItem[] };

export const NAV: NavGroup[] = [
  {
    label: 'Platform',
    items: [
      { href: '/platform', label: 'Overview', icon: LayoutDashboard, platformOnly: true, exact: true },
      { href: '/platform/tenants', label: 'Businesses', icon: Building2, platformOnly: true },
      { href: '/platform/categories', label: 'Categories', icon: Tags, platformOnly: true },
      { href: '/platform/questionnaires', label: 'Questionnaires', icon: ClipboardList, platformOnly: true },
      { href: '/platform/audit', label: 'Audit log', icon: ScrollText, platformOnly: true },
      { href: '/platform/health', label: 'System health', icon: Activity, platformOnly: true },
    ],
  },
  {
    label: 'Workspace',
    items: [
      { href: '/', label: 'Overview', icon: LayoutDashboard, tenantOnly: true },
      { href: '/onboarding', label: 'Setup', icon: Rocket, perm: ['tenant.read'], tenantOnly: true },
      { href: '/conversations', label: 'Conversations', icon: MessagesSquare, perm: ['conversations.read.all'], tenantOnly: true },
      { href: '/approvals', label: 'Approvals', icon: ClipboardCheck, perm: ['approvals.read'], tenantOnly: true },
      { href: '/tasks', label: 'AI tasks', icon: ListChecks, perm: ['tasks.read'], tenantOnly: true },
      { href: '/appointments', label: 'Appointments', icon: CalendarDays, perm: ['appointments.read.all'], tenantOnly: true },
    ],
  },
  {
    label: 'Customers',
    items: [
      { href: '/customers', label: 'Customers', icon: Users, perm: ['customers.read.all'], tenantOnly: true },
      { href: '/leads', label: 'Leads', icon: Target, perm: ['leads.read'], tenantOnly: true },
    ],
  },
  {
    label: 'AI',
    items: [
      { href: '/ai-employees', label: 'AI employees', icon: Bot, perm: ['ai.read'], tenantOnly: true },
      { href: '/knowledge', label: 'Knowledge base', icon: BookOpen, perm: ['knowledge.read'], tenantOnly: true },
    ],
  },
  {
    label: 'Business',
    items: [
      { href: '/business', label: 'Business profile', icon: Building2, perm: ['tenant.read'], tenantOnly: true },
      { href: '/team', label: 'Team', icon: UsersRound, perm: ['staff.read'], tenantOnly: true },
      { href: '/analytics', label: 'Analytics', icon: BarChart3, perm: ['analytics.read.all'], tenantOnly: true },
      { href: '/integrations', label: 'Integrations', icon: Plug, perm: ['tenant.read'], tenantOnly: true },
      { href: '/billing', label: 'Billing', icon: CreditCard, perm: ['billing.read'], tenantOnly: true },
    ],
  },
  {
    label: 'Account',
    items: [
      { href: '/notifications', label: 'Notifications', icon: Bell, perm: ['notifications.read'], tenantOnly: true },
      { href: '/audit', label: 'Audit log', icon: ScrollText, perm: ['audit.read'], tenantOnly: true },
      { href: '/privacy', label: 'Privacy', icon: ShieldCheck },
      { href: '/settings', label: 'Settings', icon: Settings },
    ],
  },
];

export function visibleNav(can: (...p: string[]) => boolean, isPlatform: boolean): NavGroup[] {
  return NAV.map((g) => ({
    ...g,
    items: g.items.filter((i) => (!i.platformOnly || isPlatform) && (!i.tenantOnly || !isPlatform) && (!i.perm || can(...i.perm))),
  })).filter((g) => g.items.length);
}
