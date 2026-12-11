'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import OnboardingAnalytics from '@/components/onboarding/OnboardingAnalytics';

function getScreen(path: string) {
  if (path === '/onboarding') return { screen: 'dashboard' as const };
  if (path.startsWith('/onboarding/list')) return { screen: 'list' as const };
  if (path.startsWith('/onboarding/bgv')) return { screen: 'bgv' as const };
  if (path.startsWith('/onboarding/employees/')) return { screen: 'profile' as const, employeeId: decodeURIComponent(path.split('/').pop() || '') };
  if (path.startsWith('/onboarding/joining-documents')) return { screen: 'joining-documents' as const };
  if (path.startsWith('/onboarding/assets')) return { screen: 'assets' as const };
  if (path.startsWith('/onboarding/finance')) return { screen: 'finance' as const };
  if (path.startsWith('/onboarding/manager-buddy')) return { screen: 'manager-buddy' as const };
  if (path.startsWith('/onboarding/training')) return { screen: 'training' as const };
  if (path.startsWith('/onboarding/policies')) return { screen: 'policies' as const };
  if (path.startsWith('/onboarding/follow-ups')) return { screen: 'follow-ups' as const };
  if (path.startsWith('/onboarding/completion')) return { screen: 'completion' as const };
  if (path.startsWith('/onboarding/tasks')) return { screen: 'tasks' as const };
  if (path.startsWith('/onboarding/templates')) return { screen: 'templates' as const };
  if (path.startsWith('/onboarding/settings')) return { screen: 'settings' as const };
  if (path.startsWith('/onboarding/reports')) return { screen: 'reports' as const };
  return { screen: 'dashboard' as const };
}

export default function OnboardingLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const current = getScreen(pathname);
  // The main dashboard already has its own data visualizations. Keeping the
  // shared analytics panel here duplicated the charts and pushed the useful
  // content below the fold, so reserve this panel for the individual screens.
  return <>
    {current.screen !== 'dashboard' && current.screen !== 'list' && current.screen !== 'bgv' && current.screen !== 'joining-documents' && current.screen !== 'assets' && current.screen !== 'manager-buddy' && current.screen !== 'training' && current.screen !== 'policies' && current.screen !== 'follow-ups' && current.screen !== 'tasks' && current.screen !== 'templates' && <OnboardingAnalytics screen={current.screen} employeeId={'employeeId' in current ? current.employeeId : undefined} />}
    {children}
  </>;
}
