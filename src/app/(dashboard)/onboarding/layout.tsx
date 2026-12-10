'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import OnboardingAnalytics from '@/components/onboarding/OnboardingAnalytics';

function getScreen(path: string) {
  if (path === '/onboarding') return { screen: 'dashboard' as const };
  if (path.startsWith('/onboarding/list')) return { screen: 'list' as const };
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
  return <>
    <OnboardingAnalytics screen={current.screen} employeeId={'employeeId' in current ? current.employeeId : undefined} />
    {children}
  </>;
}
