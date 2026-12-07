import { ErrorBoundary } from '@/components/ErrorBoundary';
import { CompaniesPage } from '@/components/CompaniesPage';
import { ContactsPage } from '@/components/ContactsPage';
import { HealthPage } from '@/components/HealthPage';
import { ProfilePage } from '@/components/ProfilePage';

// The older tools kept under "More" in the rail. They keep their own markup (restyled by the shared
// theme tokens) and live here so the router has one place that knows about them.

export const LEGACY_PAGES = {
  '/companies': CompaniesPage,
  '/contacts': ContactsPage,
  '/health': HealthPage,
  '/profile': ProfilePage,
} as const;

export type LegacyPath = keyof typeof LEGACY_PAGES;

export const isLegacyPath = (path: string): path is LegacyPath => path in LEGACY_PAGES;

export function LegacyPage({ path }: { path: LegacyPath }) {
  const Page = LEGACY_PAGES[path];
  return (
    <ErrorBoundary resetKey={path}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Page />
      </div>
    </ErrorBoundary>
  );
}
