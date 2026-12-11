'use client';

import { useMemo, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  FiLogOut,
  FiChevronLeft,
  FiChevronRight,
  FiChevronDown,
} from 'react-icons/fi';
import { useAuthStore } from '@/store/authStore';
import { useCompanyContextStore, isHiddenTenant } from '@/store/companyContextStore';
import { canRoleAccessModule, isNavSectionEnabled, dashboardHrefForRole, LEGACY_ROLE_MAP, navRoleOrLeastPrivilege, isSelfServiceRole, isSelfServicePathAllowed } from '@/lib/roleAccess';
import { navSections, PINNED_ITEMS, PICKER_ROUTES } from '@/lib/navData';
import type { NavItem, NavSection } from '@/lib/navData';
import { useTenantModuleStore } from '@/store/tenantModuleStore';
import { loggedInPhotoUrl } from '@/lib/profile-photo';
import { canAccessRecruitmentTab, matchRecruitmentTabHref } from '@/lib/recruitment-tabs';

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  isMobileMenu?: boolean;
  currentModuleKey: string | null;
  onModuleSelect: (key: string | null) => void;
}

// Modules a BGV-pending (view-only) employee may see — Leave & Attendance ONLY.
const BGV_ALLOWED_MODULE_KEYS = new Set(['leave', 'attendance']);
// …and within them, only VIEW routes (no apply/request actions).
const BGV_DENIED_HREF_PREFIXES = [
  '/leave/apply',
  '/attendance/regularize',
  '/attendance/wfh',
  '/attendance/permission',
  '/attendance/gatepass',
  '/attendance/overtime',
  '/attendance/apply-by-hr',
];

export default function Sidebar({ collapsed, onToggle, isMobileMenu = false, currentModuleKey, onModuleSelect }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const user = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  // Req-5: per-role Recruitment TAB permissions (from /api/rbac/my-permissions)
  const rbacPermissions = useAuthStore((state) => state.permissions);
  const permissionsLoaded = useAuthStore((state) => state.permissionsLoaded);
  const userRole = navRoleOrLeastPrivilege(user?.role);
  const tenantSlug = useCompanyContextStore(s => s.tenant?.slug) || '';
  const tenantId = useCompanyContextStore(s => s.tenant?.id) || '';
  const contextTenant = useCompanyContextStore(s => s.tenant);
  const fetchModules = useTenantModuleStore((state) => state.fetchModules);
  const enabledModules = useTenantModuleStore((state) => state.enabledModules);

  // Expandable groups (2026-11): clicking a parent tab like "Requisition"
  // toggles its sub-tabs (Requisition Form / Requisition List). Keys are
  // item labels; a group with an active child defaults to open.
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  // ─── GOLDEN RULE: Use companyContextStore's tenant (filtered) for branding ───
  // NEVER use user.tenant from authStore directly — it may contain hidden tenant
  // data (e.g., "Marq AI Tech Pvt Ltd"). The companyContextStore is always filtered.
  // NUCLEAR: Also hardcode-check slug and name — works even during SSR.
  const _HARDCODED_HIDDEN_SLUGS = ['3boxes-hrms-demo', '3boxeshrms'];
  const _HARDCODED_HIDDEN_NAME = 'Marq AI Tech Pvt Ltd';
  const _isHardcodedHidden = (t: { slug?: string; name?: string } | null) =>
    !t ? false :
    _HARDCODED_HIDDEN_SLUGS.includes(t.slug || '') ||
    (t.name || '').includes(_HARDCODED_HIDDEN_NAME);
  const safeTenant = (contextTenant && contextTenant.slug && !_isHardcodedHidden(contextTenant) && !isHiddenTenant(contextTenant.slug))
    ? contextTenant
    : null;
  const safeTenantLogo = safeTenant?.logo || null;
  const safeTenantName = user?.role === 'super_admin'
    ? '3Boxes'
    : (safeTenant?.name || '3Boxes');

  // Fetch tenant module flags on mount (populates roleAccess DB overrides)
  useEffect(() => {
    if (tenantId && tenantSlug) {
      fetchModules(tenantId, tenantSlug);
    }
  }, [tenantId, tenantSlug, fetchModules]);

  // Filter sections based on user role AND tenant module whitelist
  // Per-item role filtering:
  //   - If item.roles is set, the user's role must be in the list
  //   - If item.moduleKey is set, the role must pass canRoleAccessModule
  //   - Both checks must pass for the item to be visible
  //
  // IMPORTANT: Also check the LEGACY_ROLE_MAP migration target. A user with
  // role 'company_hr_admin' (legacy) maps to 'admin', so they should see
  // items tagged with roles: ['admin', ...].
  const effectiveRoles = useMemo(() => {
    const migrated = LEGACY_ROLE_MAP[userRole] || userRole;
    // Unique list: [original role, migrated role] (deduped)
    return Array.from(new Set([userRole, migrated])).filter(Boolean);
  }, [userRole]);

  // ─── BGV view-only restriction (2026-12) ───
  // An employee whose background verification is still in process sees ONLY
  // the Leave and Attendance modules (view-only). Full access unlocks
  // automatically once BGV is approved and passed.
  const bgvRestricted = user?.employee?.bgvAccessRestricted === true;

  const filteredSections = useMemo(() => {
    const tabAccessInput = { permissions: rbacPermissions, user, permissionsLoaded };
    return navSections
      .filter((section) => isNavSectionEnabled(userRole, tenantSlug, section.key, enabledModules[tenantSlug]))
      .map((section) => ({
        ...section,
        items: section.items.filter(
          (item) => {
            const itemPath = (item.href || '').split('?')[0];
            const permissionAdmin = ['super_admin', 'tenant_admin', 'ceo', 'admin'].includes(userRole);
            const permissionModuleKey = itemPath === '/preboarding' || itemPath.startsWith('/preboarding/')
              ? 'preboarding'
              : itemPath === '/onboarding' || itemPath.startsWith('/onboarding/')
                ? 'onboarding'
                : item.moduleKey;
            if (!permissionAdmin && permissionModuleKey && rbacPermissions[permissionModuleKey]?._moduleEnabled === false) {
              return false;
            }
            // 0. BGV restriction: only Leave & Attendance survive, and only
            //    the view routes (no apply/request actions).
            if (bgvRestricted && (!item.moduleKey || !BGV_ALLOWED_MODULE_KEYS.has(item.moduleKey))) {
              return false;
            }
            if (bgvRestricted && BGV_DENIED_HREF_PREFIXES.some((p) => (item.href || '').split('?')[0].startsWith(p))) {
              return false;
            }
            // 1. Module-level check (sidebar visibility for the whole module)
            if (item.moduleKey && !canRoleAccessModule(userRole, item.moduleKey)) {
              // Interviewer toggle: HR/Admin can mark a user as an interviewer
              // (User.isInterviewer). Marked employees see ONLY the "My
              // Interviews" tab from the recruitment module — everything else
              // stays hidden for self-service roles. The page + scope=mine API
              // are server-scoped to the logged-in panelist.
              if (!(itemPath === '/my-interviews' && user?.isInterviewer === true)) {
                return false;
              }
            }
            // 1b. Req-5: per-role Recruitment TAB check. When the user's roles
            // have explicit tab permission rows (STRICT mode), a recruitment
            // item is visible only if its tab checkbox is granted. Legacy
            // roles (no tab rows) keep the module-level behavior above.
            if (item.moduleKey === 'recruitment') {
              const tabKey = matchRecruitmentTabHref(item.href);
              if (tabKey && !canAccessRecruitmentTab(tabKey, tabAccessInput, true)) {
                return false;
              }
            }
            // 2. Per-item role check (granular — e.g., 'employee' can see 'Apply Leave'
            //    but not 'Leave Policy & Settings' even though both are moduleKey='leave')
            if (item.roles) {
              // Check if ANY of the user's effective roles (original + migrated) is in item.roles
              const hasRole = effectiveRoles.some(r => item.roles!.includes(r));
              if (!hasRole) return false;
            }
            // Self-service users may access only explicitly employee-tagged items
            // or routes that are on the approved self-service allowlist. This
            // keeps newly added admin links hidden even when a module is enabled.
            if (isSelfServiceRole(userRole) && !item.roles && !isSelfServicePathAllowed(item.href)) {
              return false;
            }
            // 3. No moduleKey and no roles → default to admin-only for safety
            if (!item.moduleKey && !item.roles) {
              return effectiveRoles.some(r => ['super_admin', 'tenant_admin', 'ceo', 'admin'].includes(r));
            }
            return true;
          }
        ),
      }))
      .filter((section) => section.items.length > 0)
      .map((section) => ({
        ...section,
        // BUG-REC-ORPHAN-DIVIDER (QA 2026-12): when every item under a
        // divider is hidden by role checks (e.g. recruiters lost the three
        // Settings screens), the bare "Settings" label still rendered with
        // nothing under it. Drop dividers with no surviving children.
        items: section.items.filter((item, idx) => {
          if (!item.isDivider) return true;
          for (let j = idx + 1; j < section.items.length; j++) {
            if (section.items[j].isDivider) return false;
            if (!section.items[j].isDivider) return true; // a sibling survived
          }
          return false;
        }),
      }))
      .filter((section) => section.items.length > 0);
  }, [userRole, tenantSlug, effectiveRoles, enabledModules, user, rbacPermissions, permissionsLoaded, bgvRestricted]);

  // Filter pinned items based on role (same logic as above)
  const visiblePinnedItems = useMemo(() => {
    return PINNED_ITEMS.map(item => item.href === '/dashboard'
      ? { ...item, href: dashboardHrefForRole(userRole) }
      : item).filter((item) => {
      if (bgvRestricted && (!item.moduleKey || !BGV_ALLOWED_MODULE_KEYS.has(item.moduleKey))) return false;
      if (bgvRestricted && BGV_DENIED_HREF_PREFIXES.some((p) => (item.href || '').split('?')[0].startsWith(p))) return false;
      if (item.moduleKey && !canRoleAccessModule(userRole, item.moduleKey)) return false;
      if (item.roles) {
        const hasRole = effectiveRoles.some(r => item.roles!.includes(r));
        if (!hasRole) return false;
      }
      if (isSelfServiceRole(userRole) && !item.roles && !isSelfServicePathAllowed(item.href)) return false;
      if (!item.moduleKey && !item.roles) {
        return effectiveRoles.some(r => ['super_admin', 'tenant_admin', 'ceo', 'admin'].includes(r));
      }
      return true;
    });
  }, [userRole, effectiveRoles, bgvRestricted]);

  // Find the current section
  const currentSection = currentModuleKey
    ? filteredSections.find((s) => s.key === currentModuleKey)
    : null;

  // Build the full current URL (pathname + query string) for active-item matching.
  // Many nav items now have query strings (e.g. '/recruitment?tab=jobs&single=jobs'),
  // so we need to compare both the path AND the query to highlight the right item.
  const currentFullPath = searchParams && searchParams.toString()
    ? `${pathname}?${searchParams.toString()}`
    : pathname || '';

  // Auto-detect active item — match either the full URL (path+query) or path-only
  const isItemActive = (href: string) => {
    if (href.startsWith('#')) return false; // dividers are never active
    // Full match (path + query)
    if (currentFullPath === href) return true;
    // Path-only match (for items without query strings)
    const hrefPath = href.split('?')[0];
    return pathname === hrefPath || (pathname?.startsWith(hrefPath + '/') || false);
  };

  // Check if an item is the BEST match.
  // Rules (in priority order):
  //   1. Exact full-URL match (path + query) → active
  //   2. Path-only exact match (no query on the item) → active
  //   3. Prefix match (pathname starts with hrefPath + '/')
  //      → active ONLY if no other sibling is a more specific match
  //      (i.e. no sibling has an exact match, AND no sibling has a LONGER
  //      matching prefix). This prevents both "/leave" and "/leave/reports"
  //      from being highlighted at the same time when the user is on
  //      "/leave/reports/overview" — only the longest matching prefix wins.
  const isBestMatch = (href: string, items: import('@/lib/navData').NavItem[]) => {
    if (href.startsWith('#')) return false;
    if (currentFullPath === href) return true;
    const hrefPath = href.split('?')[0];
    if (pathname === hrefPath && !href.includes('?')) return true;
    if (!pathname?.startsWith(hrefPath + '/')) return false;

    // Walk all siblings to find a more specific match.
    for (const item of items) {
      if (item.isDivider || item.href.startsWith('#')) continue;
      const itemPath = item.href.split('?')[0];
      // (a) If ANY sibling is an exact match, only that sibling is active.
      if (currentFullPath === item.href || pathname === itemPath) {
        // This item is active only if IT is the exact match.
        return pathname === hrefPath && !href.includes('?');
      }
      // (b) If ANY sibling has a LONGER matching prefix, defer to it.
      if (
        itemPath.length > hrefPath.length &&
        pathname?.startsWith(itemPath + '/')
      ) {
        return false;
      }
    }
    return true;
  };

  const handleLogout = async () => {
    await logout();
    window.location.href = '/login';
  };

  const getInitials = (name: string) => {
    return name
      .split(' ')
      .map((n) => n[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);
  };

  const photoUrl = loggedInPhotoUrl(user);

  return (
    <aside
      className={`${isMobileMenu ? 'w-full' : 'fixed left-0 top-0 h-full'} bg-thb-sidebar-bg flex flex-col transition-all duration-300 ease-in-out z-40 ${
        isMobileMenu ? '' : collapsed ? 'w-[68px]' : 'w-[260px]'
      }`}
    >
      {/* Brand Header */}
      {!isMobileMenu && (
        <div className={`flex items-center h-14 px-4 border-b border-white/[0.06] ${collapsed ? 'justify-center' : 'gap-3'}`}>
          {safeTenantLogo ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={safeTenantLogo} alt={safeTenantName} className="flex-shrink-0 w-10 h-10 rounded-xl object-contain bg-white p-2 shadow-lg ring-1 ring-white/10" />
          ) : (
            <div className="flex-shrink-0 w-10 h-10 rounded-xl bg-gradient-to-br from-green-500 via-emerald-500 to-teal-600 flex items-center justify-center shadow-lg shadow-green-500/20 ring-1 ring-white/10">
              <svg viewBox="0 0 35 11" className="w-5 h-4" fill="none">
                <rect x="0" y="0" width="9" height="9" rx="2" fill="white" opacity="0.9"/>
                <rect x="13" y="0" width="9" height="9" rx="2" fill="white" opacity="0.9"/>
                <rect x="26" y="0" width="9" height="9" rx="2" fill="white" opacity="0.9"/>
              </svg>
            </div>
          )}
          {!collapsed && (
            <div className="overflow-hidden min-w-0">
              <h1 className="text-base font-bold text-white tracking-tight truncate" title={safeTenantName}>
                <span className="truncate">{safeTenantName}</span> <span className="text-[10px] font-semibold text-green-400 tracking-wider">{user?.role === 'super_admin' ? 'Platform' : 'HRMS'}</span>
              </h1>
              <p className="text-[9px] text-thb-sidebar-text leading-none -mt-0.5">{user?.role === 'super_admin' ? 'Super Admin · Platform Control' : 'People · Process · Technology'}</p>
            </div>
          )}
        </div>
      )}

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto py-3 px-2 sidebar-scroll">
        {/* Pinned items: Home + Dashboard + Modules (always visible) */}
        <ul className="space-y-0.5 mb-2">
          {visiblePinnedItems.map((item) => {
            const isActive = isItemActive(item.href);
            return (
              <li key={item.label}>
                <Link
                  href={item.href}
                  prefetch={false}
                  onClick={() => {
                    onModuleSelect(null);
                    if (isMobileMenu) onToggle();
                  }}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-200 relative ${
                    isActive
                      ? 'bg-green-500/15 text-green-400'
                      : 'text-thb-sidebar-text hover:bg-thb-sidebar-hover hover:text-slate-200'
                  } ${collapsed ? 'justify-center' : ''}`}
                  title={collapsed ? item.label : undefined}
                >
                  {isActive && (
                    <div className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-5 bg-green-500 rounded-r-full" />
                  )}
                  <span className={`flex-shrink-0 ${isActive ? 'text-green-400' : 'text-thb-sidebar-text hover:text-slate-200'} transition-colors`}>
                    {item.icon}
                  </span>
                  {!collapsed && <span className="flex-1 whitespace-nowrap overflow-hidden">{item.label}</span>}
                </Link>
              </li>
            );
          })}
        </ul>

        <div className="mx-3 my-2 border-t border-white/[0.06]" />

        {/* Selected Module Submenu */}
        {!collapsed && currentSection ? (
          <div className="min-w-0">
            {/* Section header with back button */}
            <div className="px-3 py-2 mb-1">
              <div className="flex items-center gap-2">
                {(() => {
                  const SectionIcon = currentSection.sectionIcon;
                  return <SectionIcon className="w-4 h-4 text-green-400" />;
                })()}
                <span className="text-[10px] font-bold uppercase tracking-widest text-thb-sidebar-text/80 flex-1">
                  {currentSection.label}
                </span>
                <button
                  onClick={() => onModuleSelect(null)}
                  className="p-1 rounded text-thb-sidebar-text/50 hover:text-slate-200 hover:bg-thb-sidebar-hover transition-colors"
                  title="Back to module list"
                >
                  <FiChevronLeft className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            {/* Section items */}
            <ul className="space-y-0.5">
              {currentSection.items.map((item, idx) => {
                // Divider items render as sub-section headers
                if (item.isDivider) {
                  return (
                    <li key={`divider-${idx}`} className="mt-3 mb-1 px-3">
                      <div className="flex items-center gap-1.5">
                        <span className="text-thb-sidebar-text/40">{item.icon}</span>
                        <span className="text-[9px] font-bold uppercase tracking-widest text-thb-sidebar-text/50">
                          {item.label}
                        </span>
                      </div>
                      <div className="mt-1 border-t border-white/[0.06]" />
                    </li>
                  );
                }

                const isActive = isBestMatch(item.href, currentSection.items);

                // Expandable group (e.g. Requisition): the parent row toggles
                // its sub-tabs; a group whose child is active stays open.
                if (item.children && item.children.length > 0) {
                  const groupActive = item.children.some((c) => isBestMatch(c.href, item.children!) || isItemActive(c.href));
                  const isOpen = openGroups[item.label] ?? groupActive;
                  return (
                    <li key={item.href}>
                      <button
                        type="button"
                        onClick={() => setOpenGroups((s) => ({ ...s, [item.label]: !isOpen }))}
                        className={`flex w-full items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-all duration-200 relative ${
                          groupActive
                            ? 'bg-green-500/15 text-green-400'
                            : 'text-thb-sidebar-text hover:bg-thb-sidebar-hover hover:text-slate-200'
                        }`}
                        title={item.label}
                      >
                        {groupActive && (
                          <div className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-4 bg-green-500 rounded-r-full" />
                        )}
                        <span className={`flex-shrink-0 ${groupActive ? 'text-green-400' : 'text-thb-sidebar-text'} transition-colors`}>
                          {item.icon}
                        </span>
                        <span className="flex-1 whitespace-nowrap overflow-hidden text-left">{item.label}</span>
                        <FiChevronDown className={`w-3.5 h-3.5 flex-shrink-0 transition-transform duration-200 ${isOpen ? '' : '-rotate-90'}`} />
                      </button>
                      {isOpen && (
                        <ul className="mt-0.5 mb-1 space-y-0.5 pl-4">
                          {item.children.map((child) => {
                            const childActive = isBestMatch(child.href, item.children!);
                            return (
                              <li key={child.href}>
                                <Link
                                  href={child.href}
                                  prefetch={false}
                                  scroll={true}
                                  onClick={() => {
                                    // Same-path different-query navigation (e.g.
                                    // /requisitions → /requisitions?view=form):
                                    // Next.js Link ignores it — force it.
                                    const hrefPath = child.href.split('?')[0];
                                    const hrefQuery = child.href.includes('?') ? child.href.split('?')[1] : '';
                                    if (pathname === hrefPath && hrefQuery) {
                                      router.push(`${hrefPath}?${hrefQuery}`);
                                    }
                                    if (isMobileMenu) onToggle();
                                  }}
                                  className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-all duration-200 relative ${
                                    childActive
                                      ? 'bg-green-500/15 text-green-400'
                                      : 'text-thb-sidebar-text hover:bg-thb-sidebar-hover hover:text-slate-200'
                                  }`}
                                  title={child.label}
                                >
                                  {childActive && (
                                    <div className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-4 bg-green-500 rounded-r-full" />
                                  )}
                                  <span className={`flex-shrink-0 ${childActive ? 'text-green-400' : 'text-thb-sidebar-text'} transition-colors`}>
                                    {child.icon}
                                  </span>
                                  <span className="flex-1 whitespace-nowrap overflow-hidden text-left">{child.label}</span>
                                  {child.isNew && (
                                    <span className="flex-shrink-0 text-[8px] font-bold uppercase tracking-wider px-1 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/20">
                                      NEW
                                    </span>
                                  )}
                                </Link>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </li>
                  );
                }

                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      prefetch={false}
                      scroll={true}
                      onClick={() => {
                        // BUG FIX: when clicking a nav item whose pathname matches
                        // the current page but has a different query string (e.g.
                        // /leave → /leave?action=apply), Next.js Link doesn't
                        // trigger a navigation. Force it with router.push + a
                        // unique timestamp to bust the cache.
                        const hrefPath = item.href.split('?')[0];
                        const hrefQuery = item.href.includes('?') ? item.href.split('?')[1] : '';
                        if (pathname === hrefPath && hrefQuery) {
                          // Same path, different query — force navigation
                          const sep = hrefQuery ? '?' : '';
                          router.push(`${hrefPath}${sep}${hrefQuery}`);
                        }
                        if (isMobileMenu) onToggle();
                      }}
                      className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-all duration-200 group relative ${
                        isActive
                          ? 'bg-green-500/15 text-green-400'
                          : 'text-thb-sidebar-text hover:bg-thb-sidebar-hover hover:text-slate-200'
                      }`}
                      title={item.label}
                    >
                      {isActive && (
                        <div className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-4 bg-green-500 rounded-r-full" />
                      )}
                      <span className={`flex-shrink-0 ${isActive ? 'text-green-400' : 'text-thb-sidebar-text group-hover:text-slate-200'} transition-colors`}>
                        {item.icon}
                      </span>
                      <span className="flex-1 whitespace-nowrap overflow-hidden">{item.label}</span>
                      {item.isNew && (
                        <span className="flex-shrink-0 text-[8px] font-bold uppercase tracking-wider px-1 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/20">
                          NEW
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : !collapsed ? (
          /* No module selected — show instruction */
          <div className="px-3 py-8 text-center">
            <div className="w-12 h-12 rounded-xl bg-white/[0.03] border border-white/[0.06] flex items-center justify-center mx-auto mb-3">
              <FiChevronRight className="w-5 h-5 text-thb-sidebar-text/30" />
            </div>
            <p className="text-[11px] text-thb-sidebar-text/50 font-medium mb-1">Select a Module</p>
            <p className="text-[9px] text-thb-sidebar-text/30 leading-relaxed">
              Click on Modules above or go to the Modules page to pick a section
            </p>
          </div>
        ) : null}

        {/* When collapsed, show just the active section icon */}
        {collapsed && currentSection && (
          <div className="flex flex-col items-center py-2">
            {(() => {
              const SectionIcon = currentSection.sectionIcon;
              return (
                <button
                  onClick={() => onModuleSelect(null)}
                  className="p-2 rounded-lg bg-green-500/15 text-green-400 ring-1 ring-green-500/20 hover:bg-green-500/25 transition-colors"
                  title={currentSection.label}
                >
                  <SectionIcon className="w-5 h-5" />
                </button>
              );
            })()}
          </div>
        )}
      </nav>

      {/* Bottom Section: User Info + Collapse Toggle */}
      {!isMobileMenu && (
      <div className="border-t border-white/[0.06]">
        {/* User Info */}
        <div className={`flex items-center p-3 ${collapsed ? 'justify-center' : 'gap-3'}`}>
          {photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={photoUrl}
              alt={user?.name || 'Profile'}
              className="w-8 h-8 rounded-full object-cover ring-2 ring-white/10 flex-shrink-0"
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-green-500 to-teal-600 flex items-center justify-center text-white text-[10px] font-bold flex-shrink-0 ring-2 ring-white/10">
              {user?.name ? getInitials(user.name) : '??'}
            </div>
          )}
          {!collapsed && user && (
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium text-white truncate">{user.name}</p>
              <p className="text-[10px] text-thb-sidebar-text truncate capitalize">{user.role?.replace('_', ' ')}</p>
            </div>
          )}
          {!collapsed && (
            <button
              onClick={handleLogout}
              className="p-1.5 rounded-lg text-thb-sidebar-text hover:text-red-400 hover:bg-red-500/10 transition-colors"
              title="Logout"
            >
              <FiLogOut className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Collapse Toggle */}
        <button
          onClick={onToggle}
          className="w-full flex items-center justify-center py-2 text-thb-sidebar-text hover:text-slate-300 hover:bg-white/[0.03] transition-colors"
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? (
            <FiChevronRight className="w-4 h-4" />
          ) : (
            <FiChevronLeft className="w-4 h-4" />
          )}
        </button>

        {/* Proud Product Branding */}
        {!collapsed && (
          <div className="px-3 pb-2 pt-1 text-center">
            <div className="flex items-center justify-center gap-1.5 opacity-40 hover:opacity-70 transition-opacity">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/images/logo-3boxes-hrms.png" alt="3Boxes HRMS" className="w-4 h-4 rounded object-contain" />
              <span className="text-[9px] text-thb-sidebar-text whitespace-nowrap">Powered by 3Boxes HRMS</span>
            </div>
          </div>
        )}
      </div>
      )}
    </aside>
  );
}
