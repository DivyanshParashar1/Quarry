import type { ComponentType } from 'react';
import { AppShell } from '@/shell/AppShell';
import { AssistantProvider } from '@/shell/assistant';
import { ApplicationsPage } from '@/pages/ApplicationsPage';
import { AutoApplyPage } from '@/pages/AutoApplyPage';
import { HomePage } from '@/pages/HomePage';
import { ImportPage } from '@/pages/ImportPage';
import { isLegacyPath, LegacyPage } from '@/pages/LegacyPages';
import { JobsPage } from '@/pages/JobsPage';
import { OnboardingPage } from '@/pages/OnboardingPage';
import { OutreachReviewPage } from '@/pages/OutreachReviewPage';
import { ResumePage } from '@/pages/ResumePage';
import { SentPage } from '@/pages/SentPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { SourcesPage } from '@/pages/SourcesPage';
import { useRoute } from '@/lib/route';
import { ToastProvider } from '@/ui';

const PAGES: Record<string, ComponentType> = {
  '/': HomePage,
  '/jobs': JobsPage,
  '/jobs/sources': SourcesPage,
  '/auto-apply': AutoApplyPage,
  '/applications': ApplicationsPage,
  '/outreach': OutreachReviewPage,
  '/outreach/import': ImportPage,
  '/resume': ResumePage,
  '/sent': SentPage,
  '/settings': SettingsPage,
  '/onboarding': OnboardingPage,
};

function Page({ path }: { path: string }) {
  if (isLegacyPath(path)) return <LegacyPage path={path} />;
  const Component = PAGES[path] ?? HomePage;
  return <Component />;
}

export function App() {
  const { path } = useRoute();
  return (
    <ToastProvider>
      <AssistantProvider>
        <AppShell path={path}>
          <Page path={path} />
        </AppShell>
      </AssistantProvider>
    </ToastProvider>
  );
}
