'use client';

/**
 * PREBOARDING SETTINGS (Tab 7).
 *
 * Makes the module's code conditions CONFIGURABLE where the code honours it:
 *   • Document checklist     — the documents requested in every invitation
 *                              (add / remove / Required-Optional).
 *   • BGV timing             — 'parallel' (default): employee can be created
 *                              while BGV is in process (view-only access until
 *                              cleared). 'strict': creation blocked until BGV
 *                              passes. Enforced server-side in
 *                              /api/onboarding/convert-to-employee.
 * Fixed rules (shown read-only — they are the module's guarantees):
 *   • Employee ID is auto and continues from the last Marq number.
 *   • Full Access = hired + BGV passed; otherwise view-only Leave & Attendance.
 *   • Invitation requires joining date, department and CTC.
 *   • Document rejection always needs remarks (candidate re-uploads).
 */
import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { FiPlus, FiTrash2, FiSave, FiInfo, FiShield, FiHash, FiMail, FiAlertTriangle } from 'react-icons/fi';
import { PbShell, getAuthHeaders, Card, CardHead, Btn } from '@/components/preboarding/pb-ui';

interface ChecklistItem { label: string; requirement: string }

function Toggle({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: string }) {
  return (
    <button
      onClick={onToggle}
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/30 ${on ? 'bg-indigo-600' : 'bg-slate-200'}`}
    >
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
    </button>
  );
}

export default function PreboardingSettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [checklist, setChecklist] = useState<ChecklistItem[]>([]);
  const [bgvTiming, setBgvTiming] = useState<'parallel' | 'strict'>('parallel');
  const [joiningDateRequired, setJoiningDateRequired] = useState(true);
  const [ctcRequired, setCtcRequired] = useState(true);
  const [fullAccessRequiresBgv, setFullAccessRequiresBgv] = useState(true);
  const [newLabel, setNewLabel] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/preboarding-settings', { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load settings');
      setChecklist((json.settings?.documentChecklist || []) as ChecklistItem[]);
      setBgvTiming(json.settings?.bgvTiming === 'strict' ? 'strict' : 'parallel');
      setJoiningDateRequired(json.settings?.joiningDateRequired !== false);
      setCtcRequired(json.settings?.ctcRequired !== false);
      setFullAccessRequiresBgv(json.settings?.fullAccessRequiresBgv !== false);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/preboarding-settings', {
        method: 'PUT',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          documentChecklist: checklist.map(c => ({ label: c.label.trim(), requirement: c.requirement })),
          bgvTiming,
          joiningDateRequired,
          ctcRequired,
          fullAccessRequiresBgv,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save');
      toast.success('Settings saved');
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const addItem = () => {
    const label = newLabel.trim();
    if (!label) { toast.error('Enter a document name'); return; }
    if (checklist.some(c => c.label.toLowerCase() === label.toLowerCase())) { toast.error('Already in the list'); return; }
    setChecklist(list => [...list, { label, requirement: 'Required' }]);
    setNewLabel('');
  };

  if (loading) {
    return <div className="py-16 text-center text-sm text-slate-400">Loading settings…</div>;
  }

  return (
    <div className="space-y-4">
      <PbShell
        title="Preboarding Settings"
        subtitle="Configure the module's rules — checklist and BGV timing; other guarantees are fixed"
        onRefresh={load}
        refreshing={loading}
        image="/preboarding/settings.png"
      />

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Document checklist */}
        <Card className="p-5">
          <h3 className="text-[17px] font-semibold tracking-tight text-slate-900">Required Documents</h3>
          <p className="mt-0.5 text-xs text-slate-500">Requested in every Send Invitation mail — HR can untick per candidate before sending.</p>

          <ul className="mt-4 space-y-2">
            {checklist.map((c, i) => (
              <li key={`${c.label}-${i}`} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2.5">
                <input
                  value={c.label}
                  onChange={e => setChecklist(list => list.map((x, xi) => xi === i ? { ...x, label: e.target.value } : x))}
                  className="min-w-0 flex-1 bg-transparent text-sm font-medium text-slate-700 focus:outline-none"
                />
                <select
                  value={c.requirement}
                  onChange={e => setChecklist(list => list.map((x, xi) => xi === i ? { ...x, requirement: e.target.value } : x))}
                  className={`rounded-md px-2 py-1 text-xs font-semibold focus:outline-none ${c.requirement === 'Required' ? 'bg-rose-50 text-rose-600' : 'bg-slate-100 text-slate-500'}`}
                >
                  <option value="Required">Required</option>
                  <option value="Optional">Optional</option>
                </select>
                <button onClick={() => setChecklist(list => list.filter((_, xi) => xi !== i))}
                  className="rounded-md p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600" title="Remove">
                  <FiTrash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
            {!checklist.length && <li className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-400">No documents — add at least one.</li>}
          </ul>

          <div className="mt-3 flex gap-2">
            <input
              value={newLabel}
              onChange={e => setNewLabel(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') addItem(); }}
              placeholder="Add a document (e.g. Degree Certificate)"
              className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
            />
            <Btn size="sm" onClick={addItem} className="!px-3 !py-2"><FiPlus className="h-3.5 w-3.5" /> Add</Btn>
          </div>
        </Card>

        {/* BGV timing */}
        <Card className="p-5">
          <h3 className="flex items-center gap-2 text-[17px] font-semibold tracking-tight text-slate-900"><FiShield className="h-4 w-4 text-indigo-500" /> BGV Timing</h3>
          <p className="mt-0.5 text-xs text-slate-500">Can HR create the employee while the background check is still running?</p>

          <div className="mt-4 space-y-2.5">
            <button
              onClick={() => setBgvTiming('parallel')}
              className={`w-full rounded-lg border p-4 text-left transition-all ${bgvTiming === 'parallel' ? 'border-indigo-300 bg-indigo-50/60 ring-1 ring-indigo-200' : 'border-slate-200 bg-white hover:border-indigo-200'}`}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-slate-800">Parallel (recommended)</span>
                {bgvTiming === 'parallel' && <span className="rounded-full bg-indigo-600 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-white">Active</span>}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">Create employee once all documents are approved — even if BGV is in process. The hire gets view-only Leave &amp; Attendance until BGV passes.</p>
            </button>
            <button
              onClick={() => setBgvTiming('strict')}
              className={`w-full rounded-lg border p-4 text-left transition-all ${bgvTiming === 'strict' ? 'border-indigo-300 bg-indigo-50/60 ring-1 ring-indigo-200' : 'border-slate-200 bg-white hover:border-indigo-200'}`}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-slate-800">Strict</span>
                {bgvTiming === 'strict' && <span className="rounded-full bg-indigo-600 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-white">Active</span>}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">Employee creation is blocked until BGV is passed. Enforced on the server, not just the screen.</p>
            </button>
          </div>
        </Card>

        {/* Process gates */}
        <Card className="p-5">
          <h3 className="flex items-center gap-2 text-[17px] font-semibold tracking-tight text-slate-900"><FiAlertTriangle className="h-4 w-4 text-indigo-500" /> Process Gates</h3>
          <p className="mt-0.5 text-xs text-slate-500">Switch the module&apos;s built-in requirements on or off. All are ON by default (the code&apos;s original rules).</p>
          <ul className="mt-4 space-y-2.5">
            <li className={`flex items-center justify-between gap-4 rounded-lg border p-4 ${joiningDateRequired ? 'border-indigo-200 bg-indigo-50/40' : 'border-slate-200'}`}>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-800">Joining date required to invite</div>
                <p className="mt-0.5 text-xs text-slate-500">HR must set an expected joining date before Send Invitation.</p>
              </div>
              <Toggle on={joiningDateRequired} onToggle={() => setJoiningDateRequired(v => !v)} label="Joining date required" />
            </li>
            <li className={`flex items-center justify-between gap-4 rounded-lg border p-4 ${ctcRequired ? 'border-indigo-200 bg-indigo-50/40' : 'border-slate-200'}`}>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-800">CTC required to invite</div>
                <p className="mt-0.5 text-xs text-slate-500">HR must enter the CTC before Send Invitation.</p>
              </div>
              <Toggle on={ctcRequired} onToggle={() => setCtcRequired(v => !v)} label="CTC required" />
            </li>
            <li className={`flex items-center justify-between gap-4 rounded-lg border p-4 ${fullAccessRequiresBgv ? 'border-indigo-200 bg-indigo-50/40' : 'border-slate-200'}`}>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-800">Full access requires BGV passed</div>
                <p className="mt-0.5 text-xs text-slate-500">ON: hires without cleared BGV see Leave &amp; Attendance view-only. OFF: every hire gets full access immediately.</p>
              </div>
              <Toggle on={fullAccessRequiresBgv} onToggle={() => setFullAccessRequiresBgv(v => !v)} label="Full access requires BGV" />
            </li>
          </ul>
        </Card>

        {/* Fixed rules */}
        <Card className="p-5">
          <h3 className="flex items-center gap-2 text-[17px] font-semibold tracking-tight text-slate-900"><FiInfo className="h-4 w-4 text-indigo-500" /> Fixed module rules</h3>
          <p className="mt-0.5 text-xs text-slate-500">Guaranteed by the code — not configurable.</p>
          <div className="mt-4 grid gap-2.5">
            <div className="rounded-lg bg-slate-50 p-3.5 ring-1 ring-slate-100">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700"><FiHash className="h-3.5 w-3.5 text-indigo-500" /> Employee ID</div>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">Auto-generated and continues from the last employee number (Marq018 → Marq019). Not editable.</p>
            </div>
            <div className="rounded-lg bg-slate-50 p-3.5 ring-1 ring-slate-100">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700"><FiMail className="h-3.5 w-3.5 text-indigo-500" /> Invitation</div>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">One standard mail with the portal link. Department is always required before sending.</p>
            </div>
            <div className="rounded-lg bg-slate-50 p-3.5 ring-1 ring-slate-100">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700"><FiAlertTriangle className="h-3.5 w-3.5 text-indigo-500" /> Rejections</div>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">Rejecting a document always needs remarks — the candidate is notified and re-uploads.</p>
            </div>
          </div>
        </Card>
      </div>

      {/* Save */}
      <div className="sticky bottom-4 flex justify-end">
        <Btn onClick={save} disabled={saving} className="!px-5 !py-2.5 shadow-lg">
          <FiSave className="h-4 w-4" /> {saving ? 'Saving…' : 'Save Settings'}
        </Btn>
      </div>
    </div>
  );
}
