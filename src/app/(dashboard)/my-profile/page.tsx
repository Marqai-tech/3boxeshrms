'use client';

/**
 * Employee Self-Service — My Profile (zip6 design).
 *
 * Renders the EmpProfile screen from the zip6 portal-screens reference.
 * The previously-hardcoded PROFILE / REQ_CATS constants are derived from the
 * signed-in employee's own record fetched live:
 *
 *   • PROFILE       → GET /api/employees?own=1&limit=1
 *   • MY_REQS_INIT  → GET /api/employees/update-requests?scope=mine&status=Pending
 *                     (used only to surface "pending change" tags on each field)
 *
 * Sub-components KV + Sec are self-contained in this file.
 */

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Icon, Avatar, Btn, Card, PageHeader, Status, getAuthHeaders, apiUrl,
} from '@/components/emp-ui';

import '../employees/emp-styles.css';
import '../portal-styles.css';

/* ───────────────────── helpers ───────────────────── */

function fmtDate(d: any): string {
  if (!d) return '—';
  try {
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return '—';
    return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch { return '—'; }
}

function maskAccount(no: any): string {
  if (!no) return '—';
  const s = String(no);
  if (s.length <= 4) return s;
  return `XXXX XXXX ${s.slice(-4)}`;
}

function maskPan(p: any): string {
  if (!p) return '—';
  const s = String(p).toUpperCase();
  if (s.length <= 4) return s;
  return `XXXXX${s.slice(-4)}M`.slice(0, 10);
}

function maskAadhaar(a: any): string {
  if (!a) return '—';
  const s = String(a).replace(/\s+/g, '');
  if (s.length <= 4) return s;
  return `XXXX XXXX ${s.slice(-4)}`;
}

/** Build the zip6 PROFILE structure from a raw employee row. */
function buildProfile(emp: any): any {
  if (!emp) return null;
  const fullName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim().toUpperCase() || '—';
  const personal: any[] = [
    ['Full Name as per Aadhaar', fullName, 'major'],
    ['Date of Birth', fmtDate(emp.dateOfBirth) || '—', 'major'],
    ['Gender', emp.gender ? emp.gender.charAt(0).toUpperCase() + emp.gender.slice(1) : '—'],
    ['Marital Status', emp.maritalStatus ? emp.maritalStatus.charAt(0).toUpperCase() + emp.maritalStatus.slice(1) : '—', 'major'],
    ["Father's Name", emp.fatherName || '—'],
    ['Nationality', emp.nationality || 'Indian'],
    ['Blood Group', emp.bloodGroup || '—'],
    ['PAN Number', maskPan(emp.panNumber), 'major'],
    ['Aadhaar Number', maskAadhaar(emp.aadhaarNumber), 'major'],
  ];
  const contact: any[] = [
    ['Official Email', emp.email || emp.user?.email || '—', 'locked'],
    ['Personal Email', emp.personalEmail || emp.email || '—'],
    ['Mobile Number', emp.phone || '—'],
    ['Alternate Mobile', emp.alternatePhone || '—'],
  ];
  const address: any[] = [
    ['Current Address', emp.address || '—'],
    ['Permanent Address', emp.permanentAddress || emp.address || '—'],
  ];
  const bank: any[] = [
    ['Bank Name', emp.bankName || '—', 'major'],
    ['Account Holder Name', fullName, 'major'],
    ['Account Number', maskAccount(emp.bankAccountNo), 'major'],
    ['IFSC Code', (emp.bankIfscCode || '—').toUpperCase(), 'major'],
    ['Branch', emp.bankBranch || '—', 'auto'],
    ['Account Type', emp.bankAccountType || 'Salary'],
  ];
  const emergency: any[] = [
    ['Contact Name', emp.emergencyContactName || '—'],
    ['Relationship', emp.emergencyContactRelation || '—'],
    ['Phone', emp.emergencyContactPhone || '—'],
  ];
  const statutory: any[] = [
    ['UAN', emp.uan || '—', 'locked'],
    ['PF Account No.', emp.pfNumber || '—', 'locked'],
    ['ESI IP Number', emp.esiNumber || 'Not applicable', 'locked'],
    ['PT State', emp.ptState || '—', 'locked'],
    ['Tax Regime', emp.taxRegime || 'New Regime'],
  ];
  return { personal, contact, address, bank, emergency, statutory };
}

/** Map pending update-requests into a { fieldLabel → newValue } pending map. */
function buildPendingMap(reqs: any[]): Record<string, string> {
  const m: Record<string, string> = {};
  for (const r of reqs) {
    if ((r.status || '').toLowerCase() !== 'pending') continue;
    const label = r.fieldLabel || r.fieldName;
    if (label) m[label] = r.newValue || '—';
  }
  return m;
}

/* ───────────────────── self-contained KV + Sec ───────────────────── */

function KV({ rows, cols = 3, pending = {} }: any) {
  return (
    <dl className={`kv ${cols === 2 ? 'c2' : cols === 4 ? 'c4' : ''}`}>
      {rows.map(([l, v, t]: any) => (
        <div key={l}>
          <dt>
            {l}
            {t === 'major' && (
              <span className="hr-tag" title="Change needs HR approval">
                <Icon name="shield" size={9} />HR
              </span>
            )}
            {t === 'locked' && <Icon name="lock" size={11} className="lk" />}
          </dt>
          <dd className={/\d{4}/.test(String(v)) && !/[a-z]{4}/.test(String(v)) ? 'mono' : ''}>
            {v}
            {pending[l] && (
              <span className="pend-tag">
                <Icon name="clock" size={11} />→ {pending[l]} (pending)
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Sec({ ic, title, sub, cat, children, go }: any) {
  return (
    <Card className="sec-card"
      title={<><span className="sec-ic"><Icon name={ic} size={14} /></span>{title}</>}
      sub={sub}
      actions={cat
        ? <Btn small icon="edit" onClick={() => go('requests', 'new', cat)}>Request change</Btn>
        : <span className="row g6 muted xs"><Icon name="lock" size={12} />Contact HR</span>}>
      {children}
    </Card>
  );
}

/* ───────────────────── EmpProfile ───────────────────── */

export default function MyProfilePage() {
  const router = useRouter();
  const [me, setMe] = useState<any>(null);
  const [profile, setProfile] = useState<any>(null);
  const [pending, setPending] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const headers = getAuthHeaders();
        const [empRes, reqRes] = await Promise.all([
          fetch(apiUrl('/api/employees?own=1&limit=1'), { headers }),
          fetch(apiUrl('/api/employees/update-requests?scope=mine&status=Pending'), { headers }),
        ]);
        const empJson = await empRes.json().catch(() => ({}));
        const reqJson = await reqRes.json().catch(() => ({}));
        if (cancelled) return;
        const emp = (empJson.employees || empJson.data || [])[0] || null;
        if (!emp) { setMe(null); setLoading(false); return; }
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
        setMe({
          id: emp.employeeId || emp.id || '—',
          name: full,
          dept: emp.department?.name || '—',
          desig: emp.designation?.title || '—',
          branch: emp.branch?.name || '—',
          type: emp.employeeType || 'Full-time',
          status: status.charAt(0).toUpperCase() + status.slice(1),
          doj: fmtDate(emp.dateOfJoining),
          mgr,
          mgrId,
          level: emp.level || 'L3',
          email: emp.email || emp.user?.email || '—',
        });
        setProfile(buildProfile(emp));
        const reqList = reqJson.requests || reqJson.data || [];
        setPending(buildPendingMap(reqList));
      } catch {
        // leave empty states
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
    let url = routes[k] || '/my-profile';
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
          Loading your profile…
        </div>
      </div>
    );
  }

  if (!me || !profile) {
    return (
      <div className="content-in">
        <PageHeader icon="user" title="My Profile" sub="Your details on the employee master." />
        <Card>
          <div className="empty-st">
            We couldn&apos;t load your employee record. Please contact HR if this looks wrong.
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="content-in">
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>

      <PageHeader icon="user" title="My Profile"
        sub="Your details on the employee master. To change anything, raise an update request — you can't edit directly." />

      {/* Identity card */}
      <Card style={{ marginBottom: 16 }}>
        <div className="row jb">
          <div className="prof-head">
            <Avatar name={me.name} size={64} />
            <div>
              <h2>{me.name}</h2>
              <div className="prof-meta">
                <span className="mono">{me.id}</span>
                <span><Icon name="briefcase" size={12} />{me.desig}</span>
                <span><Icon name="building" size={12} />{me.branch}</span>
                <span><Icon name="mail" size={12} />{me.email}</span>
              </div>
            </div>
          </div>
          <div className="row g8">
            <Status s={me.status} />
            <Btn variant="primary" icon="plus" onClick={() => go('requests', 'new')}>New Update Request</Btn>
          </div>
        </div>
      </Card>

      {/* Legend */}
      <div className="legend-row" style={{ marginBottom: 12 }}>
        <span><span className="hr-tag"><Icon name="shield" size={9} />HR</span>Major — needs HR approval + proof</span>
        <span><Icon name="lock" size={12} />Locked — HR/system only</span>
        <span className="pend-tag"><Icon name="clock" size={11} />Pending change awaiting approval</span>
      </div>

      {/* Sections */}
      <div className="stack">
        <Sec ic="briefcase" title="Job & Employment" sub="Set by HR · read-only" go={go}>
          <KV cols={4} rows={[
            ['Employee ID', me.id, 'locked'],
            ['Department', me.dept, 'locked'],
            ['Designation', me.desig, 'locked'],
            ['Level', me.level, 'locked'],
            ['Reporting Manager', `${me.mgr}${me.mgrId ? ` · ${me.mgrId}` : ''}`, 'locked'],
            ['Employment Type', me.type, 'locked'],
            ['Date of Joining', me.doj, 'locked'],
            ['Work Location', me.branch, 'locked'],
          ]} />
        </Sec>

        <Sec ic="user" title="Personal Details" cat="Personal Info" go={go}>
          <KV rows={profile.personal} pending={pending} />
        </Sec>

        <div className="cols-split wide">
          <Sec ic="mail" title="Contact" cat="Contact Details" go={go}>
            <KV cols={2} rows={profile.contact} pending={pending} />
          </Sec>
          <Sec ic="phone" title="Emergency Contact" cat="Emergency Contact" go={go}>
            <KV cols={2} rows={profile.emergency} pending={pending} />
          </Sec>
        </div>

        <Sec ic="building" title="Address" cat="Address" go={go}>
          <KV cols={2} rows={profile.address} pending={pending} />
        </Sec>

        <Sec ic="briefcase" title="Bank Details" sub="Salary account · encrypted" cat="Bank Details" go={go}>
          <KV rows={profile.bank} pending={pending} />
        </Sec>

        <Sec ic="file" title="Statutory" sub="Maintained by Payroll" go={go}>
          <KV rows={profile.statutory} />
        </Sec>
      </div>
    </div>
  );
}
