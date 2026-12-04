'use client';

import { create } from 'zustand';
import { isClientLiveMode, getClientSiteMode } from '@/lib/site-mode';
import { isTenantHiddenClient, LIVE_HIDDEN_SLUGS, DEMO_HIDDEN_SLUGS, isTestPlatformHost } from '@/lib/tenant-filter';
import { setToken as persistAuthToken, removeToken as clearAuthToken, getToken as readAuthToken } from '@/lib/token-storage';

// ─── Hidden Tenant Slugs (GOLDEN RULE) ────────────────────────────
// PRIMARY: tenant-filter.ts (FOOLPROOF hostname-based detection)
// SECONDARY: site-mode.ts (env var + host header, may fail on Vercel)
function getAuthHiddenSlugs(): string[] {
  if (typeof window === 'undefined') return [];
  if (isTestPlatformHost(window.location.hostname)) return [...DEMO_HIDDEN_SLUGS];
  // PRIMARY: FOOLPROOF hostname check
  const foolproofSlugs = isTenantHiddenClient('3boxeshrms') // dummy check to see if client is live
    ? LIVE_HIDDEN_SLUGS
    : (isClientLiveMode() ? LIVE_HIDDEN_SLUGS : DEMO_HIDDEN_SLUGS);
  // Union with site-mode based slugs
  const siteModeSlugs = isClientLiveMode() ? LIVE_HIDDEN_SLUGS : DEMO_HIDDEN_SLUGS;
  return [...new Set([...foolproofSlugs, ...siteModeSlugs])];
}

function isAuthHiddenTenant(slug: string): boolean {
  if (typeof window === 'undefined') return false;
  if (isTestPlatformHost(window.location.hostname)) return DEMO_HIDDEN_SLUGS.includes(slug);
  // PRIMARY: FOOLPROOF check (direct hostname, no env vars)
  if (isTenantHiddenClient(slug)) return true;
  // SECONDARY: site-mode based check
  return (isClientLiveMode() ? LIVE_HIDDEN_SLUGS : DEMO_HIDDEN_SLUGS).includes(slug);
}

/**
 * Scrub hidden tenant data from a user object.
 * In LIVE mode, if the user's tenant slug is in the hidden list,
 * we null out tenantId and tenant so that no component ever renders
 * "Marq AI Tech Pvt Ltd" or "3Boxes HRMS Demo" on the live site.
 * For super_admin, we set tenantId to null entirely since they
 * aren't scoped to any single tenant.
 * For other users, we null it out (which may redirect them to login).
 */
function scrubHiddenTenant<T extends { tenantId?: string; tenant?: { slug?: string } | null }>(user: T): T {
  if (!user) return user;
  const hiddenSlugs = getAuthHiddenSlugs();
  if (hiddenSlugs.length === 0) return user;
  if (user.tenant?.slug && hiddenSlugs.includes(user.tenant.slug)) {
    return { ...user, tenantId: undefined, tenant: null };
  }
  return user;
}

interface TenantInfo {
  id: string;
  name: string;
  slug: string;
  plan: string;
  currency: string;
  timezone: string;
  logo?: string | null;
  status?: string;
}

interface CompanyInfo {
  id: string;
  name: string;
  code: string;
  logo?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
}

interface EmployeeInfo {
  id: string;
  employeeId: string;
  firstName: string;
  lastName: string;
  department?: string | null;
  designation?: string | null;
  branch?: string | null;
  status?: string;
  salary?: number | null;
  company?: CompanyInfo | null;
  companyId?: string | null;
  companyLogo?: string | null;
  companyName?: string | null;
  avatar?: string | null;
  // BGV-based access restriction (populated by /api/auth/me): employees whose
  // background verification is still in process get view-only Leave &
  // Attendance ONLY until BGV is approved and passed.
  bgvStatus?: string | null;
  bgvAccessRestricted?: boolean;
}

interface UserInfo {
  id: string;
  name: string;
  email: string;
  role: string;
  // Interviewer toggle (HR/Admin-set): shows the "My Interviews" sidebar tab
  isInterviewer?: boolean;
  avatar?: string | null;
  tenantId?: string;
  tenant?: TenantInfo;
  company?: CompanyInfo | null;
  // Populated by /api/auth/me — required by marketplace pages (wallet, ewa, etc.)
  // that need the logged-in user's employeeId to fetch per-employee data.
  employee?: EmployeeInfo | null;
}

// Permissions: { moduleKey: { action: boolean } }
type ModulePermissions = Record<string, boolean>;
type UserPermissions = Record<string, ModulePermissions>;

let inFlightPermissionsRequest: { token: string | null; promise: Promise<void> } | null = null;

interface AuthState {
  user: UserInfo | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  permissions: UserPermissions;
  permissionsLoaded: boolean;
  login: (email: string, password: string, rememberMe?: boolean) => Promise<boolean>;
  logout: () => Promise<void>;
  fetchUser: () => Promise<void>;
  setToken: (token: string) => void;
  fetchPermissions: () => Promise<void>;
  hasPermission: (moduleKey: string, action: string) => boolean;
  canAccessModule: (moduleKey: string) => boolean;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  token: null,
  isAuthenticated: false,
  isLoading: true,
  permissions: {},
  permissionsLoaded: false,

  login: async (email: string, password: string, rememberMe = false): Promise<boolean> => {
    try {
      set({ isLoading: true });

      // ─── Resilient fetch with auto-retry ───
      // "Failed to fetch" is a network-layer rejection (not an HTTP error
      // from our server). On flaky connections / cold Vercel lambda starts /
      // service-worker handovers / ad-blocker interference, the first
      // request can fail even though the API itself is healthy. We retry
      // once with a small backoff before giving up — and produce a clear
      // error message pointing the user at the most likely root causes.
      const doFetch = async (): Promise<Response> => {
        return await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, rememberMe }),
          cache: 'no-store',
          credentials: 'include',
        });
      };

      let res: Response;
      try {
        res = await doFetch();
      } catch (firstErr) {
        // Wait 600ms then retry once
        await new Promise((r) => setTimeout(r, 600));
        try {
          res = await doFetch();
        } catch (retryErr) {
          const msg = retryErr instanceof Error ? retryErr.message : String(retryErr);
          // Surface a helpful, actionable error to the UI
          if (msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('network')) {
            throw new Error(
              'Network error — the login request could not reach the server. ' +
              'Please check your internet connection and try again. ' +
              'If the issue persists: (1) hard-refresh the page (Ctrl+Shift+R / Cmd+Shift+R) ' +
              'to clear any cached service worker, (2) disable ad-blockers / privacy extensions ' +
              'for this site, (3) try a different browser, (4) confirm you are on https:// (not http://).'
            );
          }
          throw new Error(`Login request failed: ${msg}`);
        }
      }

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Login failed');
      }

      const { token, user: rawUser } = data;

      // ─── GOLDEN RULE: Scrub hidden tenant from authStore ───
      // On the LIVE site, we NEVER store hidden tenant data (e.g., "Marq AI Tech Pvt Ltd")
      // in authStore. This prevents Sidebar, WelcomeGreeting, and any other component
      // that reads user.tenant from displaying the hidden tenant name.
      const user = scrubHiddenTenant(rawUser);

      if (typeof window !== 'undefined') {
        persistAuthToken(token, { remember: rememberMe });
        try { sessionStorage.setItem('tb_user', JSON.stringify(user)); } catch { /* ignore */ }
        // User identity must follow the tab-scoped token; localStorage is
        // shared across tabs and can restore another user's role on refresh.
        try { localStorage.removeItem('tb_user'); } catch { /* ignore */ }
      }

      set({
        token,
        user,
        isAuthenticated: true,
        isLoading: false,
        permissions: {},
        permissionsLoaded: false,
      });

      // Login already returned the user. Refreshing /api/auth/me here doubled
      // TTFB (measured two overlapping GETs 999ms + 1924ms) and kept the
      // dashboard shell waiting. Background refresh happens on next load.
      get().fetchPermissions();
      if (user.role !== 'super_admin' && (user.role !== 'tenant_admin' && user.role !== 'ceo')) {
        void get().fetchUser();
      }

      return true;
    } catch (error: unknown) {
      set({ isLoading: false });
      throw error;
    }
  },

  logout: async () => {
    try {
      const { token } = get();
      if (token) {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          credentials: 'include',
        });
      }
    } catch (error) {
      console.error('Logout error:', error);
    } finally {
      if (typeof window !== 'undefined') {
        clearAuthToken();
        localStorage.removeItem('tb_company_ctx');
        localStorage.removeItem('tb_company_ctx_v2');
        try { sessionStorage.removeItem('tb_user'); } catch { /* ignore */ }
        try { localStorage.removeItem('tb_user'); } catch { /* ignore */ }
      }
      set({
        user: null,
        token: null,
        isAuthenticated: false,
        isLoading: false,
        permissions: {},
        permissionsLoaded: false,
      });
      // Clear tenant module cache on logout
      try {
        const { useTenantModuleStore } = require('@/store/tenantModuleStore');
        useTenantModuleStore.getState().clear();
      } catch (_e) { /* non-critical */ }
    }
  },

  fetchUser: async () => {
    const tokenAtStart = get().token;
    const storedToken = (typeof window !== 'undefined' ? readAuthToken() : null) || get().token;
    const { user: existing } = get();
    if (!existing) set({ isLoading: true });
    try {

      const res = await fetch('/api/auth/me', {
        headers: storedToken ? { Authorization: `Bearer ${storedToken}` } : {},
        credentials: 'include',
        cache: 'no-store',
      });

      // Login/logout may complete while this older session refresh is in
      // flight. Its response must not overwrite or clear the new session.
      if (get().token !== tokenAtStart) return;

      if (!res.ok) {
        if (res.status !== 401 && existing) {
          set({ isLoading: false });
          return;
        }
        if (res.status === 401 && typeof window !== 'undefined') {
          clearAuthToken();
          try { sessionStorage.removeItem('tb_user'); } catch { /* ignore */ }
          try { localStorage.removeItem('tb_user'); } catch { /* ignore */ }
        }
        set({
          user: null,
          token: null,
          isAuthenticated: false,
          isLoading: false,
        });
        return;
      }

      const rawUser = await res.json();
      if (get().token !== tokenAtStart) return;

      // ─── GOLDEN RULE: Scrub hidden tenant from authStore ───
      // On the LIVE site, we NEVER store hidden tenant data (e.g., "Marq AI Tech Pvt Ltd")
      // in authStore. This prevents Sidebar, WelcomeGreeting, and any other component
      // that reads user.tenant from displaying the hidden tenant name.
      const user = scrubHiddenTenant(rawUser);

      // ─── Tenant status guard ───
      // If the user's tenant is suspended, inactive, or pending_approval,
      // force logout and show an error. Super admins are exempt (they
      // control tenant status, not subject to it).
      if (user.role !== 'super_admin' && user.tenant?.status) {
        const blockedStatuses = ['suspended', 'inactive', 'pending_approval'];
        if (blockedStatuses.includes(user.tenant.status)) {
          // Force logout — clear token and auth state
          if (typeof window !== 'undefined') {
            clearAuthToken();
            localStorage.removeItem('tb_company_ctx');
        localStorage.removeItem('tb_company_ctx_v2');
          }
          set({
            user: null,
            token: null,
            isAuthenticated: false,
            isLoading: false,
          });
          // Show a user-friendly message
          const statusMessages: Record<string, string> = {
            suspended: 'Your tenant has been suspended by the super admin. Please contact support to reactivate your account.',
            inactive: 'Your tenant account is inactive. Please contact the super admin.',
            pending_approval: 'Your tenant is pending approval. You cannot access the platform until the super admin approves your account.',
          };
          throw new Error(statusMessages[user.tenant.status] || `Your tenant status is "${user.tenant.status}". Access denied.`);
        }
      }

      set({
        user,
        token: storedToken || get().token,
        isAuthenticated: true,
        isLoading: false,
      });
      if (typeof window !== 'undefined') {
        if (storedToken) persistAuthToken(storedToken);
        try { sessionStorage.setItem('tb_user', JSON.stringify(user)); } catch { /* ignore */ }
      }

      // Fetch permissions after user is loaded
      get().fetchPermissions();
    } catch (error) {
      if (get().token !== tokenAtStart) return;
      console.error('Fetch user error:', error);
      if (get().user) {
        set({ isLoading: false });
        return;
      }
      set({ isLoading: false });
    }
  },

  setToken: (token: string) => {
    if (typeof window !== 'undefined') {
      persistAuthToken(token);
    }
    set({ token });
  },

  fetchPermissions: async () => {
    const { token, user, permissionsLoaded } = get();
    if (!user) return;

    // Permissions are fetched once for the active session. Login and the
    // background /api/auth/me refresh can request them at nearly the same
    // time; reuse the in-flight request instead of querying RBAC twice.
    if (permissionsLoaded) return;
    if (inFlightPermissionsRequest?.token === token) {
      return inFlightPermissionsRequest.promise;
    }

    // Super admin always has all permissions.
    if (user.role === 'super_admin') {
      set({ permissionsLoaded: true });
      return;
    }

    const request = (async () => {
      try {
        const res = await fetch('/api/rbac/my-permissions', {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: 'include',
        });

        // A response from a previous login must not overwrite the current user.
        if (get().token !== token) return;
        if (res.ok) {
          const data = await res.json();
          if (get().token !== token) return;
          set({ permissions: data.permissions || {}, permissionsLoaded: true });
        } else {
          // If RBAC is not seeded yet, role-based defaults remain in effect.
          set({ permissionsLoaded: true });
        }
      } catch (error) {
        if (get().token !== token) return;
        console.error('Fetch permissions error:', error);
        set({ permissionsLoaded: true });
      }
    })();

    inFlightPermissionsRequest = { token, promise: request };
    try {
      await request;
    } finally {
      if (inFlightPermissionsRequest?.promise === request) {
        inFlightPermissionsRequest = null;
      }
    }
  },

  hasPermission: (moduleKey: string, action: string): boolean => {
    const { user, permissions } = get();

    // Super admin always has all permissions
    if (user?.role === 'super_admin') return true;

    // Check RBAC permissions
    const modulePerms = permissions[moduleKey];
    if (modulePerms && modulePerms[action] === true) {
      return true;
    }

    return false;
  },

  canAccessModule: (moduleKey: string): boolean => {
    const { user, permissions } = get();

    // Super admin always has access
    if (user?.role === 'super_admin') return true;

    // Check if user has any permission for this module (at minimum 'view')
    const modulePerms = permissions[moduleKey];
    if (modulePerms && (modulePerms.view === true || modulePerms.read === true)) {
      return true;
    }

    // Fallback: if permissions haven't been loaded yet, allow access
    // (backward compatibility before RBAC is seeded)
    return false;
  },
}));

// Initialize auth state from storage / session cookie on client
if (typeof window !== 'undefined') {
  const token = readAuthToken();
  if (token) {
    // SECURITY FIX (2026-10-29): Do NOT immediately show the cached
    // tb_user from sessionStorage. The cached user may belong to a
    // DIFFERENT account (e.g. if a previous user logged out and a new
    // user logged in on the same tab, or if "remember me" persisted an
    // old token in localStorage). Showing the stale cached user causes
    // the wrong role to appear initially (e.g. "CEO" instead of the
    // actual "Employee" role), and may grant unauthorized admin access
    // for the brief window before fetchUser() completes.
    //
    // Instead, always show a loading state and wait for fetchUser() to
    // return the fresh user data from /api/auth/me (which validates the
    // token server-side). The cached tb_user is still kept in
    // sessionStorage as a fallback for offline/quick-refresh scenarios,
    // but it is no longer set as the initial authStore.user.
    useAuthStore.setState({ token, isLoading: true });
    useAuthStore.getState().fetchUser();
  } else {
    // ─── FIX: don't call fetchUser() when there's no token ───
    // Previously this called fetchUser() UNCONDITIONALLY — even without a
    // token. That meant every page load (including /login) fired a
    // /api/auth/me request that took 30-48 seconds on Neon cold start and
    // always returned 401. In dev mode with Turbopack HMR, the module
    // re-evaluates on every hot-reload, stacking multiple in-flight 401
    // requests and creating the "automatically hitting" loop the user
    // reported.
    //
    // Without a token, the user is definitively not authenticated — no
    // need to ask the server. Set isLoading=false immediately so the
    // login page renders without waiting for a pointless 401.
    useAuthStore.setState({ token: null, isLoading: false, isAuthenticated: false, user: null });
  }
}
