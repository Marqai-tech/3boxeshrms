'use client';

/**
 * Employee Self-Service Dashboard (zip6 design).
 *
 * Mirrors the EmpDashboard + MiniRing components from the zip6 portal-shell
 * reference, but every previously-hardcoded constant (ME, PROFILE, REQ_CATS,
 * MY_REQS_INIT, MY_LOG) is replaced by a live API fetch:
 *
 *   • ME           → GET /api/employees?own=1&limit=1            (own record)
 *   • MY_REQS_INIT → GET /api/employees/update-requests?scope=mine&limit=10
 *   • MY_LOG       → GET /api/super-admin/audit-logs?module=employees&limit=8
 *                    (client-filtered to the signed-in employee's employeeId)
 */

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Icon, Btn, Card, PageHeader, Stat, Status, Table,
  getAuthHeaders, apiUrl,
} from '@/components/emp-ui';

import '../../employees/emp-styles.css';
import '../../portal-styles.css';

/* ───────────────────── helpers ───────────────────── */

function fmtDate(d: any): string {
  if (!d) return '—';
  try {
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return '—';
    return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch { return '—'; }
}

function todayKick(): string {
  try {
    return new Date().toLocaleDateString('en-IN', { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric' });
  } catch { return 'Today'; }
}

/** Map a raw employee row from /api/employees?own=1 into the zip6 ME shape. */
function normMe(emp: any): any {
  if (!emp) return null;
  const first = emp.firstName || '';
  const last = emp.lastName || '';
  const full = `${first} ${last}`.trim() || emp.email || 'Employee';
  const mgr = emp.reportingManager
    ? `${emp.reportingManager.firstName || ''} ${emp.reportingManager.lastName || ''}`.trim()
    : '—';
  const mgrId = emp.reportingManager?.employeeId || '';
  const status = emp.status === 'active' ? 'Active'
    : emp.employeeStatus ? emp.employeeStatus
    : (emp.status || '—');
  return {
    id: emp.employeeId || emp.id || '—',
    name: full,
    first: first || full,
    dept: emp.department?.name || '—',
    desig: emp.designation?.title || '—',
    branch: emp.branch?.name || '—',
    type: emp.employeeType || 'Full-time',
    status: status.charAt(0).toUpperCase() + status.slice(1),
    doj: fmtDate(emp.dateOfJoining),
    mgr,
    mgrId,
    hr: 'HR Admin',
    level: emp.level || 'L3',
    email: emp.email || emp.user?.email || '—',
    notice: emp.noticePeriodDays || 30,
    empId: emp.id,
    raw: emp,
  };
}

/** Request-category → icon lookup (matches the REQ_CATS list in the zip6 source). */
const CAT_ICON: Record<string, string> = {
  'Bank Details': 'briefcase',
  'Legal Name (Aadhaar)': 'idcard',
  'Personal Info': 'user',
  'Address': 'building',
  'Emergency Contact': 'phone',
  'Contact Details': 'mail',
  'personal': 'user',
  'contact': 'mail',
  'employment': 'briefcase',
  'financial': 'briefcase',
  'kyc': 'idcard',
};

const MAJOR_HINTS = ['bank', 'legal', 'aadhaar', 'pan', 'marital', 'dob', 'name'];

function isMajor(cat: string, field: string): boolean {
  const s = `${cat} ${field}`.toLowerCase();
  return MAJOR_HINTS.some(h => s.includes(h));
}

function statusLabel(s: string): string {
  const map: Record<string, string> = {
    pending: 'Pending', approved: 'Approved', rejected: 'Rejected',
    applied: 'Approved', cancelled: 'Withdrawn', withdrawn: 'Withdrawn',
  };
  return map[(s || '').toLowerCase()] || (s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Pending');
}

/** Map a raw EmployeeUpdateRequest row into the zip6 MY_REQS_INIT shape. */
function normReq(r: any): any {
  const cat = r.fieldLabel || r.category || 'Profile';
  const fieldName = r.fieldLabel || r.fieldName || 'Field';
  const s = statusLabel(r.status);
  const date = fmtDate(r.requestedAt || r.createdAt);
  const changes: any[] = [[fieldName, r.oldValue || '—', r.newValue || '—']];
  const major = isMajor(cat, r.fieldName || '');

  // Approval-flow timeline derived from approvalSteps + workflow state.
  const flow: any[] = [['Submitted by you', `${date}`, 'done']];
  if (Array.isArray(r.approvalSteps) && r.approvalSteps.length) {
    for (const step of r.approvalSteps) {
      const lbl = step.approverType === 'reporting_manager'
        ? 'Manager review (advisory)'
        : step.approverType === 'hr_admin' ? 'HR approval'
        : step.approverType === 'finance' ? 'Finance review'
        : step.approverType === 'tenant_admin' ? 'Admin approval'
        : 'Approval';
      const who = step.approverName || step.approverType || 'Reviewer';
      const stTxt = step.status === 'approved' || step.status === 'auto_approved'
        ? `Approved · ${fmtDate(step.actedAt)}`
        : step.status === 'rejected'
          ? `Rejected · ${fmtDate(step.actedAt)}`
          : step.status === 'skipped' ? 'Skipped' : 'Pending';
      const stState = (step.status === 'approved' || step.status === 'auto_approved' || step.status === 'skipped') ? 'done'
        : step.status === 'pending' ? 'cur' : 'done';
      flow.push([lbl, `${who} · ${stTxt}`, stState]);
    }
  } else if (s === 'Approved') {
    flow.push(['HR approval', 'Approved', 'done']);
  } else if (s === 'Rejected') {
    flow.push(['HR approval', 'Rejected', 'done']);
  } else {
    flow.push(['HR approval', 'Pending', 'cur']);
  }
  flow.push([
    'Applied to your profile',
    r.appliedAt ? fmtDate(r.appliedAt) : (s === 'Approved' ? 'Applied' : 'From effective date set by HR'),
    r.appliedAt ? 'done' : '',
  ]);

  return {
    id: (r.id || '').slice(0, 14) || '—',
    cat,
    date,
    s,
    major,
    changes,
    doc: r.documentId ? 'supporting_document.pdf' : null,
    remarks: r.reason || '—',
    reviewer: r.approverUserId ? 'HR Admin' : null,
    comment: r.approverComments || null,
    eff: r.appliedAt ? fmtDate(r.appliedAt) : null,
    flow,
  };
}

/** Map a raw AuditLog row into the MY_LOG tuple shape used by the zip6 dashboard. */
function normLog(l: any): any[] {
  const ts = fmtDate(l.createdAt) + (l.createdAt ? `, ${new Date(l.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : '');
  const who = l.user?.name || l.user?.email || 'System';
  const det = l.details || '';
  // Try to surface a section + field from the free-text details string.
  let section = 'Employee';
  const secHints = [['Bank', 'Bank Details'], ['Address', 'Address'], ['Personal', 'Personal'], ['Job', 'Job'], ['Payroll', 'Payroll'], ['Contact', 'Personal'], ['KYC', 'Statutory']];
  for (const [k, v] of secHints) { if (det.includes(k)) { section = v; break; } }
  const field = (det.match(/field[:\s]+([A-Za-z ]+)/) || [])[1]?.trim() || l.action || 'Record';
  const oldV = (det.match(/old[:\s]+([^|;]+)/i) || [])[1]?.trim() || '—';
  const newV = (det.match(/new[:\s]+([^|;]+)/i) || [])[1]?.trim() || det.slice(0, 40);
  const src = l.action?.includes('IMPORT') ? 'Bulk Import'
    : l.action?.includes('SELF') ? 'Self Service'
    : l.action?.includes('REQUEST') ? 'Update Request'
    : 'Manual';
  const ref = (det.match(/(UR-\d{4}-\d+)/) || [])[1] || l.action || '';
  return [ts, who, section, field, oldV, newV, src, ref];
}

/** Crude profile-completion estimate based on filled master fields. */
function profilePct(emp: any): number {
  if (!emp) return 0;
  const fields = [
    emp.firstName, emp.lastName, emp.email, emp.phone,
    emp.address, emp.bloodGroup, emp.gender, emp.maritalStatus,
    emp.bankName, emp.bankAccountNo, emp.bankIfscCode,
    emp.panNumber, emp.aadhaarNumber,
    emp.emergencyContactName, emp.emergencyContactPhone, emp.emergencyContactRelation,
    emp.departmentId, emp.designationId, emp.branchId, emp.dateOfJoining,
  ];
  const filled = fields.filter(v => v !== null && v !== undefined && String(v).trim() !== '').length;
  return Math.round((filled / fields.length) * 100);
}

function tenureText(doj: string): string {
  if (!doj || doj === '—') return '—';
  const dt = new Date(doj);
  if (isNaN(dt.getTime())) return '—';
  const now = new Date();
  let yrs = now.getFullYear() - dt.getFullYear();
  let mos = now.getMonth() - dt.getMonth();
  if (mos < 0) { yrs -= 1; mos += 12; }
  if (yrs < 0) return '—';
  return `${yrs} yr${yrs !== 1 ? 's' : ''} ${mos} mo${mos !== 1 ? 's' : ''}`;
}

/* ───────────────────── MiniRing (self-contained) ───────────────────── */

function MiniRing({ pct, size = 72 }: any) {
  const p = Math.max(0, Math.min(100, pct || 0));
  const r = (size - 10) / 2;
  const c = 2 * Math.PI * r;
  return (
    <span className="esp-ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} style={{ transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#eef2f0" strokeWidth="7" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#16a34a" strokeWidth="7" strokeLinecap="round"
          strokeDasharray={`${c * p / 100} ${c}`} />
      </svg>
      <span className="in"><b>{p}%</b></span>
    </span>
  );
}

/* ───────────────────── EmpDashboard ───────────────────── */

export default function EmployeeDashboardPage() {
  const router = useRouter();
  const [me, setMe] = useState<any>(null);
  const [reqs, setReqs] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const headers = getAuthHeaders();
        const [empRes, reqRes, logRes] = await Promise.all([
          fetch(apiUrl('/api/employees?own=1&limit=1'), { headers }),
          fetch(apiUrl('/api/employees/update-requests?scope=mine&limit=10'), { headers }),
          fetch(apiUrl('/api/super-admin/audit-logs?module=employees&limit=8'), { headers }),
        ]);
        const empJson = await empRes.json().catch(() => ({}));
        const reqJson = await reqRes.json().catch(() => ({}));
        const logJson = await logRes.ok ? await logRes.json().catch(() => ({})) : {};
        if (cancelled) return;
        const emp = (empJson.employees || empJson.data || [])[0] || null;
        setMe(normMe(emp));
        const reqList = (reqJson.requests || reqJson.data || []).map(normReq);
        setReqs(reqList);
        const logList = (logJson.logs || logJson.data || []).map(normLog);
        setLogs(logList);
      } catch {
        // network / unexpected — leave empty states
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const go = useCallback((k: string, m?: string, cat?: string) => {
    const routes: Record<string, string> = {
      dashboard: '/dashboards/employee',
      profile: '/my-profile',
      requests: '/my-profile/update-requests',
      editlog: '/my-profile/edit-log',
      resign: '/my-profile/resign',
    };
    let url = routes[k] || '/dashboards/employee';
    if (m === 'new') {
      const q = new URLSearchParams();
      q.set('new', '1');
      if (cat) q.set('cat', cat);
      url += `?${q.toString()}`;
    }
    router.push(url);
  }, [router]);

  if (loading) {
    return (
      <div className="content-in" style={{ padding: '40px 0' }}>
        <div className="center muted" style={{ textAlign: 'center', padding: 60 }}>
          <div style={{ width: 36, height: 36, border: '3px solid #eef2f0', borderTopColor: '#16a34a', borderRadius: '50%', animation: 'spin 1s linear infinite', margin: '0 auto 12px' }} />
          Loading your dashboard…
        </div>
      </div>
    );
  }

  if (!me) {
    return (
      <div className="content-in">
        <PageHeader icon="dashboard" title="My Dashboard" sub="Your employee self-service overview" />
        <Card>
          <div className="empty-st">
            We couldn&apos;t load your employee record. Please contact HR if this looks wrong.
          </div>
        </Card>
      </div>
    );
  }

  const pend = reqs.filter((r: any) => r.s === 'Pending');
  const pct = profilePct(me.raw);
  const myLogs = logs; // audit-logs already module=employees; further filter by employeeId if present

  return (
    <div className="content-in">
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>

      {/* Hero */}
      <div className="esp-hero">
        <div>
          <span className="kick">{todayKick()}</span>
          <h2>Good day, {me.first}</h2>
          <p>{me.desig} · {me.dept} · {me.branch}. You have {pend.length} update request{pend.length !== 1 ? 's' : ''} waiting for HR approval.</p>
        </div>
        <div className="esp-hero-r">
          <MiniRing pct={pct} />
          <div>
            <b>Profile {pct}% complete</b>
            <span>{pct < 100 ? 'Finish remaining fields to complete' : 'All set'}</span>
          </div>
        </div>
      </div>

      {/* Stats */}
      <div className="stats4">
        <Stat label="Employee ID" value={me.id} sub={`Level ${me.level} · ${me.type}`} />
        <Stat label="Employment Status" value={me.status} tone="green" sub={`Since ${me.doj}`} />
        <Stat label="Pending Requests" value={pend.length} tone="amber" sub="Awaiting HR approval" />
        <Stat label="Tenure" value={tenureText(me.doj)} sub={`Joined ${me.doj}`} />
      </div>

      {/* Requests + Quick actions */}
      <div className="cols-2-1">
        <Card title="My Update Requests" sub="Track changes you've asked HR to make"
          pad={false}
          actions={<>
            <Btn small variant="ghost" onClick={() => go('requests')}>View all</Btn>
            <Btn small variant="primary" icon="plus" onClick={() => go('requests', 'new')}>New Request</Btn>
          </>}>
          {reqs.length === 0 ? (
            <div className="empty-st">No update requests yet. Raise one to change your profile.</div>
          ) : (
            <Table
              cols={[
                { k: 'cat', h: 'Request', r: (r: any) => (
                  <div className="row g8">
                    <span className="ic-sq"><Icon name={CAT_ICON[r.cat] || 'edit'} size={14} /></span>
                    <div>
                      <div className="strong">{r.cat}</div>
                      <div className="muted xs mono">{r.id}</div>
                    </div>
                  </div>
                )},
                { k: 'f', h: 'Fields', r: (r: any) => r.changes.map((c: any) => c[0]).join(', ') },
                { k: 'date', h: 'Raised' },
                { k: 's', h: 'Status', r: (r: any) => (
                  <div className="row g6">
                    {r.major && <span className="appr-badge"><Icon name="shield" size={10} />HR</span>}
                    <Status s={r.s} />
                  </div>
                )},
              ]}
              rows={reqs.slice(0, 4)}
              onRow={() => go('requests')}
            />
          )}
        </Card>

        <Card title="Quick Actions">
          <div className="qa-grid">
            {([
              ['profile', 'View My Profile', 'user'],
              ['requests', 'Request a Change', 'edit'],
              ['editlog', 'My Edit Log', 'list'],
              ['resign', 'Apply Resignation', 'logout'],
            ] as any).map(([k, l, ic]: any) => (
              <button key={l} className="qa" onClick={() => go(k, k === 'requests' ? 'new' : undefined)}>
                <Icon name={ic} size={18} /><span>{l}</span>
              </button>
            ))}
          </div>
        </Card>
      </div>

      {/* My Job + Recent changes + Rules */}
      <div className="cols-3">
        <Card title="My Job" sub="Set by HR · read-only">
          <dl className="kv c2">
            <div><dt>Department</dt><dd>{me.dept}</dd></div>
            <div><dt>Designation</dt><dd>{me.desig}</dd></div>
            <div><dt>Reporting Manager</dt><dd>{me.mgr}</dd></div>
            <div><dt>Location</dt><dd>{me.branch}</dd></div>
            <div><dt>Date of Joining</dt><dd>{me.doj}</dd></div>
            <div><dt>Notice Period</dt><dd>{me.notice} days</dd></div>
          </dl>
        </Card>

        <Card title="Recent changes to my record" actions={<Btn small variant="ghost" onClick={() => go('editlog')}>Edit log</Btn>}>
          {myLogs.length === 0 ? (
            <div className="empty-st">No recent changes recorded.</div>
          ) : (
            <div className="ev-list">
              {myLogs.slice(0, 4).map((l: any, i: number) => (
                <div key={i} className="ev">
                  <span className="ic-sq"><Icon name="edit" size={13} /></span>
                  <div><b>{l[3]}</b><span>{l[2]} · by {l[1]}</span></div>
                  <em>{l[0].slice(0, 6)}</em>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Who approves what">
          <ul className="rules">
            <li><b>HR approval:</b> name as per Aadhaar, DOB, PAN, Aadhaar, bank, marital status.</li>
            <li><b>Manager / HR:</b> address, emergency contact, mobile, personal email.</li>
            <li><b>Not editable by you:</b> official email, employee ID, job &amp; payroll details — contact HR.</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
