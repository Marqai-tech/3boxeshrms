'use client';

import { useAuthStore } from '@/store/authStore';
import { FiShield, FiLoader } from 'react-icons/fi';

interface RoleAccessGuardProps {
  allowedRoles: string[];
  moduleKey?: string;
  action?: string;
  children: React.ReactNode;
  fallback?: React.ReactNode;
}

const Restricted = ({ message, fallback }: { message: string; fallback?: React.ReactNode }) => (
  fallback ? <>{fallback}</> : (
    <div className="flex flex-col items-center justify-center min-h-[40vh] gap-4">
      <FiShield className="w-16 h-16 text-thb-text-muted" />
      <h2 className="text-xl font-semibold text-thb-text-primary">Access Restricted</h2>
      <p className="text-thb-text-secondary text-center max-w-md">{message}</p>
    </div>
  )
);

const Checking = () => (
  <div className="flex flex-col items-center justify-center min-h-[40vh] gap-3">
    <FiLoader className="w-8 h-8 animate-spin text-thb-text-muted" />
    <p className="text-sm text-thb-text-secondary">Checking permissions…</p>
  </div>
);

export default function RoleAccessGuard({ allowedRoles, moduleKey, action, children, fallback }: RoleAccessGuardProps) {
  const { user, hasPermission, canAccessModule, permissionsLoaded } = useAuthStore();

  // Super admin always has access
  if (user?.role === 'super_admin') return <>{children}</>;

  const roleAllowed = allowedRoles.includes(user?.role || '');

  // Role-based path: admin/HR/tenant_admin roles get access immediately (no
  // need to wait for RBAC permissions to load — their role is sufficient).
  // We still optionally honour module/action permissions once loaded.
  if (roleAllowed) {
    if (permissionsLoaded && moduleKey && action && !hasPermission(moduleKey, action)) {
      return <Restricted message="You don't have permission for this action." fallback={fallback} />;
    }
    return <>{children}</>;
  }

  // RBAC-only path: non-admin role. We MUST wait for /api/rbac/my-permissions
  // to load before deciding — otherwise we'd block legit RBAC-permitted users
  // with a flash of "Access Restricted". Show a loading spinner while waiting.
  if (!permissionsLoaded) {
    return <Checking />;
  }

  const rbacAllowed = !!(moduleKey && action && hasPermission(moduleKey, action));
  const rbacModuleAllowed = !!(moduleKey && canAccessModule(moduleKey));
  if (rbacAllowed || rbacModuleAllowed) {
    return <>{children}</>;
  }

  return <Restricted message="You don't have permission to access this section. Contact your administrator for access." fallback={fallback} />;
}
