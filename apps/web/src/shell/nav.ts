import {
  Activity,
  Archive,
  Briefcase,
  Building2,
  ClipboardList,
  FileText,
  House,
  MessageCircle,
  Send,
  SlidersHorizontal,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
}

/** Rail order: Home, Jobs, Applications, Outreach, Resume, Sent, then the Assistant button and Settings. */
export const MAIN_NAV: readonly NavItem[] = [
  { path: '/', label: 'Home', icon: House },
  { path: '/jobs', label: 'Jobs', icon: Briefcase },
  { path: '/applications', label: 'Applications', icon: ClipboardList },
  { path: '/outreach', label: 'Outreach', icon: Send },
  { path: '/resume', label: 'Resume', icon: FileText },
  { path: '/sent', label: 'Sent', icon: Archive },
];

export const ASSISTANT_ICON: LucideIcon = MessageCircle;
export const SETTINGS_NAV: NavItem = {
  path: '/settings',
  label: 'Settings',
  icon: SlidersHorizontal,
};

/** Older tools that are not in the new rail but stay reachable. */
export const MORE_NAV: readonly NavItem[] = [
  { path: '/companies', label: 'Companies', icon: Building2 },
  { path: '/contacts', label: 'Contacts', icon: Users },
  { path: '/health', label: 'Health', icon: Activity },
  { path: '/profile', label: 'Profile', icon: UserRound },
];

export interface PageTitle {
  title: string;
  crumb?: string;
}

const TITLES: Array<[path: string, title: PageTitle]> = [
  ['/outreach/import', { title: 'Outreach', crumb: 'Import list' }],
  ['/outreach', { title: 'Outreach', crumb: 'Review drafts' }],
  ['/jobs/sources', { title: 'Jobs', crumb: 'Sources' }],
  ['/auto-apply', { title: 'Applications', crumb: 'Auto-apply' }],
  ['/applications', { title: 'Applications' }],
  ['/jobs', { title: 'Jobs' }],
  ['/resume', { title: 'Resume studio' }],
  ['/sent', { title: 'Sent' }],
  ['/settings', { title: 'Settings' }],
  ['/onboarding', { title: 'Setup' }],
  ['/companies', { title: 'Companies' }],
  ['/contacts', { title: 'Contacts' }],
  ['/health', { title: 'Health' }],
  ['/profile', { title: 'Profile' }],
];

export function titleFor(path: string): PageTitle {
  return TITLES.find(([p]) => p === path)?.[1] ?? { title: 'Home' };
}

/** The rail item that stays highlighted on a page (sub-pages light up their parent). */
export function railPathFor(path: string): string {
  if (path === '/auto-apply') return '/applications';
  if (path === '/onboarding') return '/settings';
  const all = [...MAIN_NAV, SETTINGS_NAV, ...MORE_NAV];
  return (
    all
      .filter((n) => n.path !== '/' && (path === n.path || path.startsWith(`${n.path}/`)))
      .sort((a, b) => b.path.length - a.path.length)[0]?.path ?? '/'
  );
}
