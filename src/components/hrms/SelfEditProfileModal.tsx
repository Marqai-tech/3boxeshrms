'use client';

/**
 * Task 162 — ESS "Edit Profile" modal (own-profile self-service editing).
 *
 * The server-side self-edit flow already existed (PATCH /api/users/profile:
 * low-risk fields applied directly, high-risk routed to the update-request
 * approval workflow, identity fields locked) but after the Task-154 My-Profile
 * unification NO UI element invoked it for employees — the Edit button on the
 * shared employee detail page is gated to HR/admin roles only. This modal
 * restores the missing entry point for employees on /my-profile.
 *
 * Scope: the low-risk contact block (applied directly on save). Everything
 * HR-managed (names, bank, KYC, employment) stays with the existing
 * Employees → Update Requests channel.
 */
import { useMemo, useState } from 'react';
import { toast } from 'react-hot-toast';
import { FiX, FiSave, FiLoader } from 'react-icons/fi';
import { getToken } from '@/lib/token-storage';

function getAuthHeaders(): Record<string, string> {
  const token = getToken();
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

export type SelfEditEmployeeValues = {
  id: string;
  phone?: string | null;
  personalEmail?: string | null;
  currentAddress?: string | null;
  currentCity?: string | null;
  currentState?: string | null;
  currentZipCode?: string | null;
  currentCountry?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  emergencyContactRelation?: string | null;
  // Bank fields (2026-12): the candidate portal no longer collects bank
  // details, so employees self-FILL their bank info here when it is EMPTY.
  // Once a value exists it is HR-managed (Update Requests).
  bankName?: string | null;
  bankAccountNo?: string | null;
  bankIfscCode?: string | null;
};

type FieldDef = { key: keyof SelfEditEmployeeValues; label: string; type?: 'text' | 'email' | 'tel'; placeholder?: string; full?: boolean };

const FIELDS: FieldDef[] = [
  { key: 'phone', label: 'Phone Number', type: 'tel', placeholder: '+91 98765 43210' },
  { key: 'personalEmail', label: 'Personal Email', type: 'email', placeholder: 'you@example.com' },
  { key: 'currentAddress', label: 'Current Address', full: true, placeholder: 'House / street / area' },
  { key: 'currentCity', label: 'City' },
  { key: 'currentState', label: 'State' },
  { key: 'currentZipCode', label: 'ZIP Code' },
  { key: 'currentCountry', label: 'Country' },
  { key: 'emergencyContactName', label: 'Emergency Contact Name' },
  { key: 'emergencyContactPhone', label: 'Emergency Contact Phone', type: 'tel' },
  { key: 'emergencyContactRelation', label: 'Emergency Contact Relation', placeholder: 'e.g. Spouse / Parent' },
];

// Bank fields are only self-fillable while EMPTY (the new-hire flow leaves
// them blank because bank details are not collected in the candidate portal).
const BANK_FIELDS: FieldDef[] = [
  { key: 'bankName', label: 'Bank Name', placeholder: 'e.g. HDFC Bank' },
  { key: 'bankAccountNo', label: 'Bank Account Number', placeholder: 'Account number for payroll' },
  { key: 'bankIfscCode', label: 'Bank IFSC Code', placeholder: 'e.g. HDFC0001234' },
];

export default function SelfEditProfileModal({
  employee,
  onClose,
  onSaved,
}: {
  employee: SelfEditEmployeeValues;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const initial = useMemo<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const f of [...FIELDS, ...BANK_FIELDS]) out[f.key as string] = String((employee as Record<string, unknown>)?.[f.key as string] ?? '');
    return out;
  }, [employee]);

  const [values, setValues] = useState<Record<string, string>>(initial);
  const [saving, setSaving] = useState(false);
  const [photoPreview, setPhotoPreview] = useState<string | null>(
    (employee as Record<string, unknown>)?.avatar as string || null
  );
  const empAny = employee as Record<string, unknown>;
  const initials = `${(empAny.firstName as string)?.[0] || ''}${(empAny.lastName as string)?.[0] || ''}`.toUpperCase() || '?';

  const changed = [...FIELDS, ...BANK_FIELDS].filter((f) => (values[f.key as string] ?? '') !== (initial[f.key as string] ?? ''));
  // Bank fields can only be FILLED (not changed) — an existing value is
  // HR-managed and goes through the Update Requests channel instead.
  const bankLockedFields = BANK_FIELDS.filter((f) => String(initial[f.key as string] ?? '').trim() !== '');
  const bankEditable = BANK_FIELDS.filter((f) => String(initial[f.key as string] ?? '').trim() === '');

  const handleSave = async () => {
    if (!changed.length) {
      toast.error('Nothing to update — edit at least one field.');
      return;
    }
    const emailField = changed.find((f) => f.key === 'personalEmail' && String(values.personalEmail || '').trim());
    if (emailField && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(values.personalEmail).trim())) {
      toast.error('Personal Email is not valid.');
      return;
    }
    // A bank field that already has a value cannot be changed here.
    if (changed.some((f) => BANK_FIELDS.some((b) => b.key === f.key) && bankLockedFields.some((b) => b.key === f.key))) {
      toast.error('Bank details that are already on file are managed by HR — raise an Update Request to change them.');
      return;
    }
    const changedBank = changed.filter((f) => BANK_FIELDS.some((b) => b.key === f.key));
    if (changedBank.length > 0 && changedBank.length < BANK_FIELDS.length && bankEditable.length === BANK_FIELDS.length) {
      toast.error('Fill all three bank fields (Bank Name, Account Number, IFSC) together.');
      return;
    }
    setSaving(true);
    try {
      const payload: Record<string, string> = {};
      for (const f of changed) payload[f.key as string] = String(values[f.key as string] ?? '').trim();
      const res = await fetch('/api/users/profile', {
        method: 'PATCH',
        headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || `Update failed (HTTP ${res.status})`);
      }
      const applied: string[] = data?.appliedFields || [];
      const pending: string[] = data?.pendingFields || [];
      const skipped: string[] = data?.skippedFields || [];
      if (applied.length) toast.success(`Updated: ${applied.join(', ')}`);
      if (pending.length) toast.success(`Sent for HR approval: ${pending.join(', ')}`);
      if (skipped.length) toast.error(`Not editable here: ${skipped.join(', ')}`);
      if (!applied.length && !pending.length && !skipped.length) toast.success('Profile saved');
      onSaved?.();
      onClose();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={saving ? undefined : onClose} />
      <div className="relative w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Edit Profile</h3>
            <p className="text-xs text-slate-500 mt-0.5">Contact details save instantly; HR-managed fields go through Update Requests.</p>
          </div>
          <button onClick={onClose} disabled={saving} className="p-2 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors disabled:opacity-50" aria-label="Close">
            <FiX className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-5 overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {FIELDS.map((f) => (
              <div key={f.key as string} className={f.full ? 'sm:col-span-2' : ''}>
                <label className="block text-xs font-medium text-slate-600 mb-1.5" htmlFor={`self-edit-${f.key as string}`}>{f.label}</label>
                <input
                  id={`self-edit-${f.key as string}`}
                  type={f.type || 'text'}
                  value={values[f.key as string] ?? ''}
                  placeholder={f.placeholder}
                  onChange={(e) => setValues((v) => ({ ...v, [f.key as string]: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-500 transition"
                />
              </div>
            ))}
          </div>
          {/* ─── Bank details (self-fill when empty — 2026-12) ─── */}
          <div className="mt-5">
            <h4 className="text-xs font-semibold text-slate-700 uppercase tracking-wide mb-1">Bank Details (Payroll)</h4>
            {bankEditable.length > 0 ? (
              <>
                <p className="text-[11px] text-slate-500 mb-2.5">
                  Bank details were not collected during preboarding — fill them below. Once saved they are managed by HR.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {BANK_FIELDS.map((f) => (
                    <div key={f.key as string}>
                      <label className="block text-xs font-medium text-slate-600 mb-1.5" htmlFor={`self-edit-${f.key as string}`}>{f.label}</label>
                      <input
                        id={`self-edit-${f.key as string}`}
                        type="text"
                        value={values[f.key as string] ?? ''}
                        placeholder={f.placeholder}
                        onChange={(e) => setValues((v) => ({ ...v, [f.key as string]: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-500 transition"
                      />
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">
                Your bank details are on file and are managed by HR — raise changes from
                <span className="font-medium text-slate-700"> Employees → Update Requests</span>.
              </p>
            )}
          </div>

          <p className="mt-4 text-[11px] leading-relaxed text-slate-500 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">
            Name and date of birth are managed by HR — raise them from
            <span className="font-medium text-slate-700"> Employees → Update Requests</span>.
          </p>

          {/* Profile Photo Upload */}
          <div className="mt-4">
            <label className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide">Profile Photo</label>
            <div className="mt-2 flex items-center gap-4">
              <div className="relative">
                {photoPreview ? (
                  <img src={photoPreview} alt="Profile" className="h-16 w-16 rounded-xl object-cover border-2 border-slate-200" />
                ) : (
                  <div className="h-16 w-16 rounded-xl bg-gradient-to-br from-slate-400 to-slate-500 flex items-center justify-center text-white text-lg font-bold border-2 border-slate-200">
                    {initials}
                  </div>
                )}
                <label className="absolute -bottom-2 -right-2 flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-thb-primary text-white shadow-md ring-2 ring-white transition-all hover:bg-thb-primary-dark hover:scale-110" title="Upload photo">
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                  </svg>
                  <input type="file" accept="image/*" className="hidden" onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (file.size > 5 * 1024 * 1024) { toast.error('Image must be under 5MB'); return; }
                    const reader = new FileReader();
                    reader.onload = async () => {
                      const dataUrl = reader.result as string;
                      setPhotoPreview(dataUrl);
                      const loadingToast = toast.loading('Uploading photo...');
                      try {
                        const r = await fetch('/api/auth/me', {
                          method: 'PATCH',
                          headers: { 'Content-Type': 'application/json', ...(typeof window !== 'undefined' && localStorage.getItem('tb_token') ? { Authorization: `Bearer ${localStorage.getItem('tb_token')}` } : {}) },
                          body: JSON.stringify({ avatar: dataUrl }),
                        });
                        const d = await r.json();
                        if (!r.ok) throw new Error(d.error || 'Failed');
                        toast.success(d.avatarPending ? 'Photo submitted — pending HR approval' : 'Profile photo updated!', { id: loadingToast });
                      } catch {
                        toast.error('Failed to upload photo', { id: loadingToast });
                      }
                    };
                    reader.readAsDataURL(file);
                  }} />
                </label>
              </div>
              <p className="text-[11px] text-slate-500">Click the + button to upload or change your profile photo. Max 5MB. JPG, PNG, or WebP.</p>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-100 bg-slate-50/60 rounded-b-2xl">
          <button onClick={onClose} disabled={saving} className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 transition-colors disabled:opacity-50">
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving || changed.length === 0}
            className="inline-flex items-center gap-2 px-5 py-2 rounded-lg text-sm font-medium text-white bg-gradient-to-r from-teal-600 via-fuchsia-500 to-cyan-500 hover:from-teal-700 hover:via-fuchsia-600 hover:to-cyan-600 shadow-md shadow-fuchsia-200/50 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {saving ? <FiLoader className="w-4 h-4 animate-spin" /> : <FiSave className="w-4 h-4" />}
            {saving ? 'Saving…' : `Save ${changed.length ? `(${changed.length})` : ''}`}
          </button>
        </div>
      </div>
    </div>
  );
}
