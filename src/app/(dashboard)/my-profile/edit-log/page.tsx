'use client';

/**
 * Employee Self-Service — My Edit Log (zip6 design).
 *
 * Renders the EmpEditLog screen from the zip6 portal-screens reference.
 * The previously-hardcoded MY_LOG list is fetched live:
 *
 *   1. GET /api/employees?own=1&limit=1            → resolve own employeeId
 *   2. GET /api/super-admin/audit-logs?module=employees&limit=100
 *      → client-filtered to rows whose `details` mention the employeeId
 *
 * Sub-component SRC_TONE + table rendering are self-contained in this file.
 */

import { useEffect, useState } from 'react';
import {
  PageHeader, Card, Btn, Avatar, Badge, SearchBox, Input, Table,
  Icon, getAuthHeaders, apiUrl, toast,
} from '@/components/emp-ui';

import '../../employees/emp-styles.css';
import '../../portal-styles.css';

/* ───────────────────── helpers ───────────────────── */

function fmtTs(d: any): string {
  if (!d) return '—';
  try {
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return '—';
    const date = dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    const time = dt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    return `${date}, ${time}`;
  } catch { return '—'; }
}

const SRC_TONE: Record<string, string> = {
  Manual: 'blue',
  'Bulk Import': 'purple',
  'Self Service': 'gray',
  'Update Request': 'gray',
};

/** Map a raw AuditLog row into the MY_LOG tuple shape used by the zip6 table. */
function normLog(l: any): any[] {
  const ts = fmtTs(l.createdAt);
  const who = l.user?.name || l.user?.email || 'System';
  const det = l.details || l.action || '';

  // Try to surface a section + field from the free-text details string.
  const secHints: [string, string][] = [
    ['Bank', 'Bank Details'],
    ['Address', 'Address'],
    ['Personal', 'Personal'],
    ['Job', 'Job'],
    ['Payroll', 'Payroll'],
    ['Contact', 'Personal'],
    ['KYC', 'Statutory'],
    ['Emergency', 'Emergency Contact'],
  ];
  let section = 'Employee';
  for (const [k, v] of secHints) { if (det.includes(k)) { section = v; break; } }

  let field = 'Record';
  const fm = det.match(/field[:\s]+([A-Za-z _]+)/i);
  if (fm) field = fm[1].trim();
  else if (det.match(/name/i)) field = 'Name';
  else if (det.match(/address/i)) field = 'Address';
  else if (det.match(/bank/i)) field = 'Bank Details';
  else if (det.match(/designation|job/i)) field = 'Designation';
  else if (det.match(/salary|ctc|payroll/i)) field = 'CTC';

  const oldMatch = det.match(/old[:\s]+([^|;\n]+)/i);
  const newMatch = det.match(/new[:\s]+([^|;\n]+)/i);
  const oldV = oldMatch ? oldMatch[1].trim() : '—';
  const newV = newMatch ? newMatch[1].trim() : (det.length > 60 ? det.slice(0, 60) + '…' : det);

  const src = /IMPORT/i.test(l.action || '') ? 'Bulk Import'
    : /SELF/i.test(l.action || '') ? 'Self Service'
    : /REQUEST/i.test(l.action || '') ? 'Update Request'
    : 'Manual';

  const ref = (det.match(/(UR-\d{4}-\d+)/) || [])[1]
    || (det.match(/(EMP-[A-Z0-9-]+)/) || [])[1]
    || l.action
    || '';

  return [ts, who, section, field, oldV, newV, src, ref];
}

/* ───────────────────── EmpEditLog ───────────────────── */

export default function MyEditLogPage() {
  const [me, setMe] = useState<any>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [section, setSection] = useState('');
  const [source, setSource] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const headers = getAuthHeaders();
        // 1) Resolve own employeeId.
        const empRes = await fetch(apiUrl('/api/employees?own=1&limit=1'), { headers });
        const empJson = await empRes.json().catch(() => ({}));
        if (cancelled) return;
        const emp = (empJson.employees || empJson.data || [])[0] || null;
        const empId = emp?.employeeId || emp?.id || '';
        const empName = emp ? `${emp.firstName || ''} ${emp.lastName || ''}`.trim() : 'Employee';
        setMe({ id: empId, name: empName });

        // 2) Fetch audit logs for the employees module.
        const logRes = await fetch(apiUrl('/api/super-admin/audit-logs?module=employees&limit=100'), { headers });
        const logJson = logRes.ok ? await logRes.json().catch(() => ({})) : {};
        const allLogs = logJson.logs || logJson.data || [];

        // 3) Filter to own employeeId (audit-logs `details` is free-text).
        const mine = empId
          ? allLogs.filter((l: any) => {
              const det = `${l.details || ''} ${l.action || ''}`;
              return det.includes(empId) || det.includes(empName);
            })
          : allLogs;

        const tuples = mine.map(normLog);
        setRows(tuples);
      } catch {
        // leave empty
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const filtered = rows.filter((l: any) => {
    if (section && l[2] !== section) return false;
    if (source && l[6] !== source) return false;
    if (search) {
      const hay = JSON.stringify(l).toLowerCase();
      if (!hay.includes(search.toLowerCase())) return false;
    }
    return true;
  });

  if (loading) {
    return (
      <div className="content-in" style={{ padding: '40px 0' }}>
        <div className="center muted" style={{ textAlign: 'center', padding: 60 }}>
          <div style={{ width: 36, height: 36, border: '3px solid #eef2f0', borderTopColor: '#16a34a', borderRadius: '50%', animation: 'spin 1s linear infinite', margin: '0 auto 12px' }} />
          Loading your edit log…
        </div>
      </div>
    );
  }

  return (
    <div className="content-in">
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>

      <PageHeader icon="edit" title="My Edit Log"
        sub="Every change made to your employee record — who changed it, when, and why"
        actions={<Btn icon="download" onClick={() => toast('Downloading my_edit_log.pdf', 'blue')}>Download</Btn>} />

      <Card pad={false}>
        <div className="toolbar">
          <SearchBox placeholder="Search field…" value={search} onChange={(e: any) => setSearch(e.target.value)} />
          <div className="sel">
            <select className="inp" value={section} onChange={(e: any) => setSection(e.target.value)}>
              <option value="">All sections</option>
              {['Personal', 'Address', 'Bank Details', 'Job', 'Payroll', 'Emergency Contact', 'Statutory'].map(o => <option key={o}>{o}</option>)}
            </select>
            <Icon name="down" size={14} />
          </div>
          <div className="sel">
            <select className="inp" value={source} onChange={(e: any) => setSource(e.target.value)}>
              <option value="">All sources</option>
              {['Update Request', 'Self Service', 'Manual', 'Bulk Import'].map(o => <option key={o}>{o}</option>)}
            </select>
            <Icon name="down" size={14} />
          </div>
          <Input type="date" style={{ width: 150 }} />
          <span className="muted">to</span>
          <Input type="date" style={{ width: 150 }} />
        </div>

        {filtered.length === 0 ? (
          <div className="empty-st">
            No edits on record yet. {me?.id ? `Showing audit entries for employee ${me.id}.` : ''}{' '}
            If you&apos;ve raised update requests, approved changes will appear here once applied.
          </div>
        ) : (
          <Table
            cols={[
              { k: 0, h: 'Timestamp', r: (r: any) => <span className="mono xs">{r[0]}</span> },
              { k: 1, h: 'Changed By', r: (r: any) => <div className="row g8"><Avatar name={r[1]} size={24} />{r[1]}</div> },
              { k: 2, h: 'Section', r: (r: any) => <Badge>{r[2]}</Badge> },
              { k: 3, h: 'Field' },
              { k: 4, h: 'Old Value', r: (r: any) => <s className="muted">{r[4]}</s> },
              { k: 5, h: 'New Value', r: (r: any) => <span className="new-v">{r[5]}</span> },
              { k: 6, h: 'Source', r: (r: any) => <Badge tone={SRC_TONE[r[6]] || 'gray'}>{r[6]}</Badge> },
              { k: 7, h: 'Reference', r: (r: any) => <span className="muted xs mono">{r[7]}</span> },
            ]}
            rows={filtered}
          />
        )}

        <div className="pager">
          <span className="muted xs">
            Showing {filtered.length} of {rows.length} entries · read-only
            {me?.id ? ` · ${me.id}` : ''}
          </span>
        </div>
      </Card>
    </div>
  );
}
