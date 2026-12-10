'use client';

/**
 * HR Onboarding Review page.
 *
 * The document-centric conversion hub:
 * - HR reviews uploaded documents (approve/reject)
 * - HR initiates BGV (vendor case or manual status)
 * - Once ALL documents are reviewed & accepted, HR converts the candidate to
 *   a HIRED employee via "Create Employee (Hired)":
 *     • Employee ID auto-continues from the last number (Marq018 → Marq019)
 *     • HR creates the password
 *     • The invitation with the login details is emailed to the candidate
 *     • My Profile is auto-populated from the candidate portal
 * - Until BGV is approved the new hire only has view-only Leave & Attendance;
 *   approving BGV unlocks full employee access.
 */

import { useEffect, useState, useCallback } from 'react';
import {
  FiCheckCircle, FiXCircle, FiClock, FiShield, FiUserPlus, FiLoader,
  FiRefreshCw, FiAlertCircle, FiFileText, FiKey, FiCopy, FiEye, FiInfo, FiAward,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import OnboardingAnalytics from '@/components/onboarding/OnboardingAnalytics';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

interface DocumentRow {
  id: string;
  documentType: string;
  documentLabel: string;
  status: string;
  reviewNotes?: string;
  uploadedAt?: string;
  fileName?: string;
  required?: boolean | null;
}

interface Candidate {
  id: string;
  candidateName: string;
  candidateEmail: string;
  jobTitle?: string;
  onboardingStatus: string;
  backgroundCheckStatus: string;
  companyEmail?: string;
  ctc?: number;
  joiningDate?: string;
  employeeId?: string | null;
  portalSubmittedAt?: string | null;
  documents: DocumentRow[];
}

interface VendorOption {
  id: string;
  name: string;
  status?: string;
}

interface HireOptions {
  departments: { id: string; name: string }[];
  designations: { id: string; title: string }[];
  managers: { id: string; name: string; employeeId?: string }[];
}

interface HirePrefill {
  candidateName: string;
  candidateEmail: string;
  companyEmail: string | null;
  departmentId: string | null;
  designationId: string | null;
  reportingManagerId: string | null;
  employmentType: string;
  workMode: string;
  dateOfJoining: string | null;
  bgvStatus: string;
}

interface HireResult {
  employeeCode: string;
  loginEmail: string;
  personalEmail: string | null;
  password: string;
  loginUrl: string;
  emailSent: boolean;
}

const STANDARD_BGV_CHECKS = [
  { type: 'address', label: 'Address Verification' },
  { type: 'employment', label: 'Previous Employment Verification' },
  { type: 'education', label: 'Education Verification' },
  { type: 'criminal', label: 'Criminal Record Check' },
  { type: 'identity', label: 'Identity Verification (Aadhaar/PAN)' },
  { type: 'reference', label: 'Reference Check' },
];

const STATUS_LABELS: Record<string, string> = {
  bgv_pending: 'BGV Pending',
  bgv_cleared: 'BGV Cleared',
  provisional_employee: 'Provisional Employee',
  active_employee: 'Active Employee',
  bgv_failed: 'BGV Failed',
  candidate: 'Candidate',
  pending: 'Pending',
};

const STATUS_COLORS: Record<string, string> = {
  bgv_pending: 'bg-amber-100 text-amber-800',
  bgv_cleared: 'bg-sky-100 text-sky-800',
  provisional_employee: 'bg-blue-100 text-blue-800',
  active_employee: 'bg-emerald-100 text-emerald-800',
  bgv_failed: 'bg-red-100 text-red-800',
  candidate: 'bg-slate-100 text-slate-700',
};

const DOC_STATUS_COLORS: Record<string, string> = {
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  submitted: 'bg-blue-50 text-blue-700 border-blue-200',
  approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  rejected: 'bg-red-50 text-red-700 border-red-200',
};

function generatePassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  let pwd = '';
  const arr = new Uint32Array(12);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
    for (let i = 0; i < 12; i++) pwd += chars[arr[i] % chars.length];
  } else {
    for (let i = 0; i < 12; i++) pwd += chars[Math.floor(Math.random() * chars.length)];
  }
  return `Marq@${pwd}1`;
}

export default function OnboardingReviewPage() {
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  // ─── Initiate BGV with Vendor ───
  const [bgvModalOpen, setBgvModalOpen] = useState(false);
  const [bgvCandidate, setBgvCandidate] = useState<Candidate | null>(null);
  const [vendors, setVendors] = useState<VendorOption[]>([]);
  const [vendorsLoading, setVendorsLoading] = useState(false);
  const [selectedVendorId, setSelectedVendorId] = useState('');
  const [selectedChecks, setSelectedChecks] = useState<string[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [bgvDueDate, setBgvDueDate] = useState('');
  const [bgvInstructions, setBgvInstructions] = useState('');
  const [bgvSubmitting, setBgvSubmitting] = useState(false);

  // ─── Create Employee (Hired) ───
  const [hireModalOpen, setHireModalOpen] = useState(false);
  const [hireCandidate, setHireCandidate] = useState<Candidate | null>(null);
  const [hireLoading, setHireLoading] = useState(false);
  const [hireSubmitting, setHireSubmitting] = useState(false);
  const [hireOptions, setHireOptions] = useState<HireOptions | null>(null);
  const [hirePrefill, setHirePrefill] = useState<HirePrefill | null>(null);
  const [nextEmployeeCode, setNextEmployeeCode] = useState('');
  const [hireReadiness, setHireReadiness] = useState<{ canCreate: boolean; documentsApproved: number; documentsTotal: number } | null>(null);
  const [hireForm, setHireForm] = useState({ companyEmail: '', departmentId: '', designationId: '', reportingManagerId: '', dateOfJoining: '', employmentType: 'full_time', workMode: 'office', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [hireResult, setHireResult] = useState<HireResult | null>(null);

  const openBgvModal = async (c: Candidate) => {
    setBgvCandidate(c);
    setBgvModalOpen(true);
    setSelectedVendorId('');
    setSelectedChecks(STANDARD_BGV_CHECKS.slice(0, 5).map(x => x.type));
    setSelectedDocIds((c.documents || []).filter(d => d.status === 'approved').map(d => d.id));
    setBgvDueDate('');
    setBgvInstructions('');
    setVendorsLoading(true);
    try {
      const res = await fetch('/api/vendors', { headers: getAuthHeaders() });
      const data = await res.json();
      const active = (data.vendors || []).filter((v: VendorOption) => !v.status || v.status === 'active');
      setVendors(active);
      // Only one active vendor exists? Select it automatically — an untouched
      // "Select vendor…" dropdown otherwise leaves the submit button disabled
      // with no explanation (HR dead-end reported 2026-11).
      if (active.length === 1) setSelectedVendorId(active[0].id);
    } catch { setVendors([]); } finally { setVendorsLoading(false); }
  };

  const toggleCheck = (type: string) => {
    setSelectedChecks(prev => prev.includes(type) ? prev.filter(t => t !== type) : [...prev, type]);
  };

  const toggleDoc = (id: string) => {
    setSelectedDocIds(prev => prev.includes(id) ? prev.filter(d => d !== id) : [...prev, id]);
  };

  const handleInitiateVendorBGV = async () => {
    if (!bgvCandidate) return;
    if (!selectedVendorId) { toast.error('Select a vendor company'); return; }
    if (selectedChecks.length === 0) { toast.error('Select at least one verification check'); return; }
    setBgvSubmitting(true);
    try {
      const res = await fetch('/api/bgv/initiate', {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({
          candidateEmail: bgvCandidate.candidateEmail,
          candidateName: bgvCandidate.candidateName,
          preboardingCandidateId: bgvCandidate.id,
          vendorCompanyId: selectedVendorId,
          checks: selectedChecks.map(t => {
            const def = STANDARD_BGV_CHECKS.find(s => s.type === t);
            return { type: t, label: def?.label || t };
          }),
          documents: selectedDocIds,
          dueDate: bgvDueDate || undefined,
          instructions: bgvInstructions || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to initiate BGV');
      toast.success(`BGV request sent to vendor — ${data.vendor || 'vendor'} notified`);
      setBgvModalOpen(false);
      setBgvCandidate(null);
      fetchCandidates();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed');
    } finally { setBgvSubmitting(false); }
  };

  // ─── Create Employee (Hired): open modal + prefill ───
  const openHireModal = async (c: Candidate) => {
    setHireCandidate(c);
    setHireModalOpen(true);
    setHireResult(null);
    setHireLoading(true);
    setHireForm({ companyEmail: '', departmentId: '', designationId: '', reportingManagerId: '', dateOfJoining: '', employmentType: 'full_time', workMode: 'office', password: '' });
    try {
      const res = await fetch(`/api/onboarding/convert-to-employee?preboardingCandidateId=${encodeURIComponent(c.id)}`, { headers: getAuthHeaders() });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load');
      setHireOptions(data.options || null);
      setHirePrefill(data.candidate || null);
      setNextEmployeeCode(data.nextEmployeeCode || '');
      setHireReadiness(data.readiness || null);
      setHireForm({
        companyEmail: data.candidate?.companyEmail || '',
        departmentId: data.candidate?.departmentId || '',
        designationId: data.candidate?.designationId || '',
        reportingManagerId: data.candidate?.reportingManagerId || '',
        dateOfJoining: (data.candidate?.dateOfJoining || '').slice(0, 10) || new Date().toISOString().slice(0, 10),
        employmentType: data.candidate?.employmentType || 'full_time',
        workMode: data.candidate?.workMode || 'office',
        password: generatePassword(),
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to load employee creation data');
      setHireModalOpen(false);
    } finally { setHireLoading(false); }
  };

  const handleCreateEmployee = async () => {
    if (!hireCandidate) return;
    if (hireForm.password.length < 8) { toast.error('Password must be at least 8 characters'); return; }
    if (!hireForm.departmentId) { toast.error('Select a department'); return; }
    if (!hireForm.designationId) { toast.error('Select a designation'); return; }
    setHireSubmitting(true);
    try {
      const res = await fetch('/api/onboarding/convert-to-employee', {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({
          preboardingCandidateId: hireCandidate.id,
          password: hireForm.password,
          companyEmail: hireForm.companyEmail || undefined,
          departmentId: hireForm.departmentId || undefined,
          designationId: hireForm.designationId || undefined,
          reportingManagerId: hireForm.reportingManagerId || undefined,
          dateOfJoining: hireForm.dateOfJoining || undefined,
          employmentType: hireForm.employmentType || undefined,
          workMode: hireForm.workMode || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create employee');
      setHireResult({
        employeeCode: data.employeeCode,
        loginEmail: data.loginEmail,
        personalEmail: data.personalEmail,
        password: data.password,
        loginUrl: data.loginUrl,
        emailSent: data.emailSent,
      });
      toast.success(data.message || `Employee created — ${data.employeeCode}`);
      fetchCandidates();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed');
    } finally { setHireSubmitting(false); }
  };

  const fetchCandidates = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/onboarding/pipeline', { headers: getAuthHeaders() });
      if (!res.ok) throw new Error(`Failed (${res.status})`);
      const data = await res.json();
      setCandidates(Array.isArray(data) ? data : (data.candidates || data.data || []));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchCandidates(); }, [fetchCandidates]);

  const handleDocReview = async (docId: string, action: 'approve' | 'reject') => {
    const notes = action === 'reject' ? prompt('Reason for rejection (required):') : '';
    if (action === 'reject' && !notes?.trim()) { toast.error('Reason required for rejection'); return; }
    setActionLoading(docId);
    try {
      const res = await fetch(`/api/onboarding/documents/${docId}/review`, {
        method: 'PATCH', headers: getAuthHeaders(),
        body: JSON.stringify({ action, notes }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      toast.success(`Document ${action === 'approve' ? 'approved' : 'rejected'}`);
      fetchCandidates();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed');
    } finally { setActionLoading(null); }
  };

  const handleBGV = async (candidateId: string, bgvStatus: string) => {
    setActionLoading(`${candidateId}-bgv`);
    try {
      const res = await fetch('/api/onboarding/bgv', {
        method: 'PATCH', headers: getAuthHeaders(),
        body: JSON.stringify({ preboardingCandidateId: candidateId, bgvStatus }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed');
      toast.success(data.message || `BGV: ${bgvStatus}`);
      fetchCandidates();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed');
    } finally { setActionLoading(null); }
  };

  if (loading) return (<div className="flex items-center justify-center py-12 text-muted-foreground"><FiLoader className="h-5 w-5 animate-spin mr-2" /> Loading onboarding candidates…</div>);
  if (error) return (<div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 flex items-start gap-2"><FiAlertCircle className="h-5 w-5 shrink-0 mt-0.5" /><div>{error}</div></div>);

  return (
    <div className="space-y-6">
      <OnboardingAnalytics screen="review" />
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2"><FiUserPlus className="h-6 w-6 text-emerald-600" /> Onboarding Review</h1>
          <p className="text-sm text-muted-foreground mt-1">Review candidate documents, initiate BGV, then convert accepted candidates to hired employees with login details.</p>
        </div>
        <button onClick={fetchCandidates} disabled={loading} className="px-3 py-1.5 text-sm border rounded-lg hover:bg-accent flex items-center gap-2"><FiRefreshCw className="h-4 w-4" /> Refresh</button>
      </div>

      {/* Flow guide */}
      <div className="rounded-xl border border-emerald-100 bg-emerald-50/60 px-4 py-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-emerald-900">
        <span className="font-semibold flex items-center gap-1"><FiInfo className="h-3.5 w-3.5" /> Flow:</span>
        <span>1. Candidate fills My Profile + uploads documents</span>
        <span className="text-emerald-300">→</span>
        <span>2. HR reviews &amp; accepts every document</span>
        <span className="text-emerald-300">→</span>
        <span>3. HR initiates BGV</span>
        <span className="text-emerald-300">→</span>
        <span>4. HR creates the employee (Hired) — auto Employee ID, HR-set password, invitation to the candidate&apos;s email</span>
        <span className="text-emerald-300">→</span>
        <span>5. BGV approved → full employee access</span>
      </div>

      {candidates.length === 0 ? (
        <div className="text-center py-12 border rounded-lg">
          <FiUserPlus className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
          <h3 className="font-medium">No candidates in onboarding pipeline</h3>
          <p className="text-sm text-muted-foreground mt-1">Convert a candidate to start the onboarding process.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {candidates.map((c) => {
            const isExpanded = expandedId === c.id;
            const approvedDocs = c.documents?.filter(d => d.status === 'approved').length || 0;
            const submittedDocs = c.documents?.filter(d => d.status === 'submitted').length || 0;
            const totalDocs = c.documents?.length || 0;
            const allDocsApproved = totalDocs > 0 && approvedDocs === totalDocs;
            const employeeLinked = Boolean(c.employeeId);
            return (
              <div key={c.id} className="border rounded-lg overflow-hidden">
                {/* Header row */}
                <div className="p-4 flex items-center gap-3 cursor-pointer hover:bg-muted/30" onClick={() => setExpandedId(isExpanded ? null : c.id)}>
                  <div className="w-10 h-10 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center text-sm font-semibold shrink-0">
                    {(c.candidateName || '?').split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-medium flex items-center gap-2 flex-wrap">
                      {c.candidateName}
                      <span className={`text-xs px-2 py-0.5 rounded-full ${STATUS_COLORS[c.onboardingStatus] || 'bg-slate-100 text-slate-700'}`}>{STATUS_LABELS[c.onboardingStatus] || c.onboardingStatus}</span>
                      <span className={`text-xs px-2 py-0.5 rounded-full ${c.backgroundCheckStatus === 'cleared' ? 'bg-emerald-100 text-emerald-700' : c.backgroundCheckStatus === 'failed' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}`}>BGV: {c.backgroundCheckStatus}</span>
                      {employeeLinked && <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-600 text-white">Employee created</span>}
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">{c.candidateEmail} · {c.companyEmail || 'No company email'} · {c.jobTitle || 'No position'}</div>
                  </div>
                  <div className="text-xs text-muted-foreground flex items-center gap-3 shrink-0">
                    <span>{approvedDocs}/{totalDocs} approved</span>
                    {submittedDocs > 0 && <span className="text-blue-600">{submittedDocs} pending review</span>}
                  </div>
                </div>

                {/* Expanded details */}
                {isExpanded && (
                  <div className="border-t bg-muted/10 p-4 space-y-4">
                    {/* Documents */}
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2 flex items-center gap-1"><FiFileText className="h-3.5 w-3.5" /> Documents</h4>
                      <div className="space-y-2">
                        {c.documents?.map(doc => (
                          <div key={doc.id} className="flex items-center gap-3 p-2 border rounded-md bg-background">
                            <div className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 ${doc.status === 'approved' ? 'bg-emerald-100 text-emerald-600' : doc.status === 'rejected' ? 'bg-red-100 text-red-600' : doc.status === 'submitted' ? 'bg-blue-100 text-blue-600' : 'bg-slate-100 text-slate-500'}`}>
                              <FiFileText className="h-4 w-4" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="text-sm font-medium">{doc.documentLabel}</div>
                              <div className="text-xs text-muted-foreground">
                                {doc.fileName && <span>{doc.fileName}</span>}
                                {doc.uploadedAt && <span> · {new Date(doc.uploadedAt).toLocaleDateString('en-IN')}</span>}
                              </div>
                              {doc.reviewNotes && <div className="text-xs text-red-600 mt-0.5">Note: {doc.reviewNotes}</div>}
                            </div>
                            <span className={`text-xs px-2 py-0.5 rounded-full border ${DOC_STATUS_COLORS[doc.status] || DOC_STATUS_COLORS.pending}`}>{doc.status}</span>
                            {doc.status === 'submitted' && (
                              <div className="flex gap-1 shrink-0">
                                <button onClick={() => handleDocReview(doc.id, 'approve')} disabled={actionLoading === doc.id} className="p-1.5 rounded-md text-emerald-600 hover:bg-emerald-50" title="Approve"><FiCheckCircle className="h-4 w-4" /></button>
                                <button onClick={() => handleDocReview(doc.id, 'reject')} disabled={actionLoading === doc.id} className="p-1.5 rounded-md text-red-500 hover:bg-red-50" title="Reject"><FiXCircle className="h-4 w-4" /></button>
                              </div>
                            )}
                          </div>
                        ))}
                        {(!c.documents || c.documents.length === 0) && <div className="text-sm text-muted-foreground text-center py-2">No documents</div>}
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex flex-wrap gap-2 pt-2 border-t">
                      {/* THE conversion: available once every document is reviewed & accepted */}
                      {!employeeLinked && allDocsApproved && (
                        <button onClick={() => openHireModal(c)} className="px-3 py-1.5 text-xs bg-emerald-600 text-white rounded-md hover:bg-emerald-700 flex items-center gap-1.5 font-semibold shadow-sm">
                          <FiUserPlus className="h-3.5 w-3.5" /> Create Employee (Hired)
                        </button>
                      )}
                      {!employeeLinked && !allDocsApproved && totalDocs > 0 && (
                        <span className="text-xs text-muted-foreground flex items-center gap-1 px-2 py-1.5 bg-muted/40 rounded-md">
                          <FiInfo className="h-3.5 w-3.5" /> Create Employee unlocks once all {totalDocs} documents are accepted ({approvedDocs} approved)
                        </span>
                      )}
                      {employeeLinked && (
                        <span className="text-xs text-emerald-700 flex items-center gap-1 px-2 py-1.5 bg-emerald-50 border border-emerald-200 rounded-md">
                          <FiCheckCircle className="h-3.5 w-3.5" /> Employee created — status: Hired
                        </span>
                      )}
                      {(c.onboardingStatus === 'bgv_pending' || c.onboardingStatus === 'provisional_employee') && c.backgroundCheckStatus !== 'cleared' && c.backgroundCheckStatus !== 'failed' && (
                        <button onClick={() => openBgvModal(c)} className="px-3 py-1.5 text-xs bg-teal-600 text-white rounded-md hover:bg-teal-700 flex items-center gap-1.5"><FiShield className="h-3.5 w-3.5" /> Initiate BGV with Vendor</button>
                      )}
                      {c.backgroundCheckStatus !== 'cleared' && c.backgroundCheckStatus !== 'failed' && !employeeLinked && (
                        <button onClick={() => handleBGV(c.id, 'in_progress')} disabled={actionLoading === `${c.id}-bgv`} className="px-3 py-1.5 text-xs border rounded-md hover:bg-accent flex items-center gap-1.5"><FiClock className="h-3.5 w-3.5" /> Start BGV</button>
                      )}
                      {c.backgroundCheckStatus !== 'cleared' && c.backgroundCheckStatus !== 'failed' && (
                        <>
                          <button onClick={() => handleBGV(c.id, 'approved')} disabled={actionLoading === `${c.id}-bgv`} className="px-3 py-1.5 text-xs bg-emerald-600 text-white rounded-md hover:bg-emerald-700 flex items-center gap-1.5"><FiCheckCircle className="h-3.5 w-3.5" /> Approve BGV</button>
                          <button onClick={() => handleBGV(c.id, 'failed')} disabled={actionLoading === `${c.id}-bgv`} className="px-3 py-1.5 text-xs bg-red-600 text-white rounded-md hover:bg-red-700 flex items-center gap-1.5"><FiXCircle className="h-3.5 w-3.5" /> Fail BGV</button>
                        </>
                      )}
                      {c.backgroundCheckStatus === 'in_progress' && (
                        <span className="text-xs text-blue-600 flex items-center gap-1 px-2 py-1.5"><FiLoader className="h-3.5 w-3.5 animate-spin" /> BGV in progress…</span>
                      )}
                      {c.backgroundCheckStatus === 'cleared' && (
                        <span className="text-xs text-emerald-700 flex items-center gap-1 px-2 py-1.5"><FiCheckCircle className="h-3.5 w-3.5" /> BGV approved{employeeLinked ? ' — full employee access enabled' : ' — create the employee when ready'}</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ─── Create Employee (Hired) modal ─── */}
      {hireModalOpen && hireCandidate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => !hireSubmitting && !hireResult && setHireModalOpen(false)}>
          <div className="bg-background rounded-xl shadow-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            {!hireResult ? (
              <>
                <div className="p-4 border-b">
                  <h3 className="font-semibold flex items-center gap-2"><FiUserPlus className="h-4 w-4 text-emerald-600" /> Create Employee (Hired)</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {hireCandidate.candidateName} — {hireCandidate.candidateEmail}. Documents reviewed &amp; accepted. The invitation with the login details is emailed to the candidate.
                  </p>
                </div>
                {hireLoading ? (
                  <div className="p-8 flex items-center justify-center text-muted-foreground text-sm"><FiLoader className="h-5 w-5 animate-spin mr-2" /> Preparing employee creation…</div>
                ) : (
                  <div className="p-4 space-y-4">
                    {/* Auto Employee ID */}
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3">
                      <div>
                        <p className="text-xs font-semibold text-emerald-800 flex items-center gap-1"><FiAward className="h-3.5 w-3.5" /> Employee ID (auto)</p>
                        <p className="text-[11px] text-emerald-700 mt-0.5">Continues from the last employee number</p>
                      </div>
                      <span className="text-xl font-bold text-emerald-800">{nextEmployeeCode}</span>
                    </div>

                    {/* Readiness */}
                    {hireReadiness && (
                      <div className={`text-xs rounded-lg px-3 py-2 border ${hireReadiness.canCreate ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
                        {hireReadiness.documentsApproved}/{hireReadiness.documentsTotal} documents approved
                        {hirePrefill ? ` · BGV: ${hirePrefill.bgvStatus}` : ''}
                        {hirePrefill && hirePrefill.bgvStatus !== 'cleared' && ' — the new hire gets view-only Leave & Attendance until BGV is approved'}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="sm:col-span-2">
                        <label className="text-xs font-medium mb-1 block">Company / Login Email</label>
                        <input type="email" value={hireForm.companyEmail} onChange={(e) => setHireForm(f => ({ ...f, companyEmail: e.target.value }))} placeholder="e.g. firstname@marqaitech.com" className="w-full text-sm border rounded-md px-2 py-1.5 bg-background" />
                        <p className="text-[11px] text-muted-foreground mt-0.5">The candidate can log in with this email or the Employee ID. Leave the HR-set password below.</p>
                      </div>
                      <div>
                        <label className="text-xs font-medium mb-1 block">Department *</label>
                        <select value={hireForm.departmentId} onChange={(e) => setHireForm(f => ({ ...f, departmentId: e.target.value }))} className="w-full text-sm border rounded-md px-2 py-1.5 bg-background">
                          <option value="">Select department…</option>
                          {hireOptions?.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="text-xs font-medium mb-1 block">Designation *</label>
                        <select value={hireForm.designationId} onChange={(e) => setHireForm(f => ({ ...f, designationId: e.target.value }))} className="w-full text-sm border rounded-md px-2 py-1.5 bg-background">
                          <option value="">Select designation…</option>
                          {hireOptions?.designations.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="text-xs font-medium mb-1 block">Reporting Manager</label>
                        <select value={hireForm.reportingManagerId} onChange={(e) => setHireForm(f => ({ ...f, reportingManagerId: e.target.value }))} className="w-full text-sm border rounded-md px-2 py-1.5 bg-background">
                          <option value="">None</option>
                          {hireOptions?.managers.map(m => <option key={m.id} value={m.id}>{m.name}{m.employeeId ? ` (${m.employeeId})` : ''}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="text-xs font-medium mb-1 block">Date of Joining</label>
                        <input type="date" value={hireForm.dateOfJoining} onChange={(e) => setHireForm(f => ({ ...f, dateOfJoining: e.target.value }))} className="w-full text-sm border rounded-md px-2 py-1.5 bg-background" />
                      </div>
                      <div>
                        <label className="text-xs font-medium mb-1 block">Employment Type</label>
                        <select value={hireForm.employmentType} onChange={(e) => setHireForm(f => ({ ...f, employmentType: e.target.value }))} className="w-full text-sm border rounded-md px-2 py-1.5 bg-background">
                          <option value="full_time">Full Time</option>
                          <option value="part_time">Part Time</option>
                          <option value="contract">Contract</option>
                          <option value="internship">Internship</option>
                          <option value="consultant">Consultant</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-xs font-medium mb-1 block">Work Mode</label>
                        <select value={hireForm.workMode} onChange={(e) => setHireForm(f => ({ ...f, workMode: e.target.value }))} className="w-full text-sm border rounded-md px-2 py-1.5 bg-background">
                          <option value="office">Office</option>
                          <option value="hybrid">Hybrid</option>
                          <option value="remote">Remote</option>
                        </select>
                      </div>

                      {/* HR-created password */}
                      <div className="sm:col-span-2">
                        <label className="text-xs font-medium mb-1 block flex items-center gap-1"><FiKey className="h-3.5 w-3.5" /> Login Password (you create this) *</label>
                        <div className="flex gap-2">
                          <div className="relative flex-1">
                            <input type={showPassword ? 'text' : 'password'} value={hireForm.password} onChange={(e) => setHireForm(f => ({ ...f, password: e.target.value }))} className="w-full text-sm border rounded-md px-2 py-1.5 bg-background pr-9" placeholder="Minimum 8 characters" />
                            <button type="button" onClick={() => setShowPassword(v => !v)} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground" title={showPassword ? 'Hide' : 'Show'}>
                              <FiEye className="h-4 w-4" />
                            </button>
                          </div>
                          <button type="button" onClick={() => setHireForm(f => ({ ...f, password: generatePassword() }))} className="px-3 py-1.5 text-xs border rounded-md hover:bg-accent whitespace-nowrap">Generate</button>
                        </div>
                        <p className="text-[11px] text-muted-foreground mt-0.5">This password is included in the invitation email to {hireCandidate.candidateEmail}.</p>
                      </div>
                    </div>

                    <div className="text-[11px] text-muted-foreground bg-muted/40 border rounded-md px-3 py-2 leading-relaxed">
                      On create: the candidate becomes <span className="font-medium">Hired</span>, the Employee ID <span className="font-medium">{nextEmployeeCode}</span> is issued automatically, My Profile is auto-populated from the candidate portal (bank details stay empty — the employee fills them in HRMS later){hirePrefill && hirePrefill.bgvStatus !== 'cleared' ? ', and until BGV is approved the new hire sees view-only Leave & Attendance only' : ''}.
                    </div>
                  </div>
                )}
                <div className="p-4 border-t flex items-center justify-end gap-2">
                  <button onClick={() => setHireModalOpen(false)} disabled={hireSubmitting} className="px-3 py-1.5 text-sm border rounded-md hover:bg-accent">Cancel</button>
                  <button onClick={handleCreateEmployee} disabled={hireSubmitting || hireLoading} className="px-4 py-1.5 text-sm bg-emerald-600 text-white rounded-md hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 font-semibold">
                    {hireSubmitting ? <><FiLoader className="h-4 w-4 animate-spin" /> Creating…</> : <><FiUserPlus className="h-4 w-4" /> Create Employee &amp; Send Invite</>}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="p-4 border-b">
                  <h3 className="font-semibold flex items-center gap-2 text-emerald-700"><FiCheckCircle className="h-4 w-4" /> Employee created — Hired</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {hireResult.emailSent
                      ? `Invitation with the login details was emailed to ${hireResult.personalEmail || hireCandidate.candidateEmail}.`
                      : 'The invitation email could not be delivered — share the details below with the candidate manually.'}
                  </p>
                </div>
                <div className="p-4 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {[
                      { label: 'Employee ID (auto)', value: hireResult.employeeCode },
                      { label: 'Login Email', value: hireResult.loginEmail },
                      { label: 'Password (HR-created)', value: hireResult.password, secret: true },
                      { label: 'Login URL', value: hireResult.loginUrl },
                    ].map(item => (
                      <div key={item.label} className="rounded-lg border px-3 py-2">
                        <p className="text-[11px] font-medium text-muted-foreground">{item.label}</p>
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className="text-sm font-semibold break-all">{item.value}</span>
                          <button type="button" onClick={() => { navigator.clipboard?.writeText(String(item.value)); toast.success(`${item.label} copied`); }} className="p-1 rounded text-muted-foreground hover:text-foreground shrink-0" title="Copy">
                            <FiCopy className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="text-[11px] text-muted-foreground bg-muted/40 border rounded-md px-3 py-2 leading-relaxed">
                    The new hire&apos;s My Profile is auto-populated from the candidate portal. Bank details are empty — the employee can fill them in HRMS My Profile after BGV approval. Until BGV is approved the account has view-only Leave &amp; Attendance access.
                  </div>
                </div>
                <div className="p-4 border-t flex items-center justify-end gap-2">
                  <button onClick={() => setHireModalOpen(false)} className="px-4 py-1.5 text-sm bg-emerald-600 text-white rounded-md hover:bg-emerald-700 font-semibold">Done</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ─── Initiate BGV with Vendor modal ─── */}
      {bgvModalOpen && bgvCandidate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => !bgvSubmitting && setBgvModalOpen(false)}>
          <div className="bg-background rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="p-4 border-b">
              <h3 className="font-semibold flex items-center gap-2"><FiShield className="h-4 w-4 text-teal-600" /> Initiate BGV with Vendor</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Candidate: {bgvCandidate.candidateName} ({bgvCandidate.candidateEmail}) — documents and verification checks will be shared with the selected vendor.
              </p>
            </div>
            <div className="p-4 space-y-4">
              {/* Vendor */}
              <div>
                <label className="text-xs font-medium mb-1 block">Vendor Company *</label>
                {vendorsLoading ? (
                  <div className="text-xs text-muted-foreground flex items-center gap-2 py-1"><FiLoader className="h-3.5 w-3.5 animate-spin" /> Loading vendors…</div>
                ) : vendors.length === 0 ? (
                  <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-2">No active vendors found. Add one under Vendors first.</div>
                ) : (
                  <select value={selectedVendorId} onChange={(e) => setSelectedVendorId(e.target.value)} className="w-full text-sm border rounded-md px-2 py-1.5 bg-background">
                    <option value="">Select vendor…</option>
                    {vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                  </select>
                )}
              </div>
              {/* Checks */}
              <div>
                <label className="text-xs font-medium mb-1 block">Verification Checks *</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 border rounded-md p-2 max-h-40 overflow-y-auto">
                  {STANDARD_BGV_CHECKS.map(chk => (
                    <label key={chk.type} className="flex items-center gap-2 text-xs cursor-pointer">
                      <input type="checkbox" checked={selectedChecks.includes(chk.type)} onChange={() => toggleCheck(chk.type)} className="accent-teal-600" />
                      {chk.label}
                    </label>
                  ))}
                </div>
              </div>
              {/* Documents */}
              <div>
                <label className="text-xs font-medium mb-1 block">Share Documents (approved pre-selected)</label>
                <div className="space-y-1.5 border rounded-md p-2 max-h-40 overflow-y-auto">
                  {(bgvCandidate.documents || []).length === 0 && <div className="text-xs text-muted-foreground">No documents uploaded yet.</div>}
                  {(bgvCandidate.documents || []).map(d => (
                    <label key={d.id} className="flex items-center gap-2 text-xs cursor-pointer">
                      <input type="checkbox" checked={selectedDocIds.includes(d.id)} onChange={() => toggleDoc(d.id)} className="accent-teal-600" />
                      <span className="flex-1">{d.documentLabel} <span className="text-muted-foreground">({d.status})</span></span>
                    </label>
                  ))}
                </div>
              </div>
              {/* Due date + instructions */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium mb-1 block">Due Date</label>
                  <input type="date" value={bgvDueDate} onChange={(e) => setBgvDueDate(e.target.value)} className="w-full text-sm border rounded-md px-2 py-1.5 bg-background" />
                </div>
                <div>
                  <label className="text-xs font-medium mb-1 block">Instructions for vendor</label>
                  <input type="text" value={bgvInstructions} onChange={(e) => setBgvInstructions(e.target.value)} placeholder="e.g. Complete within 7 days" className="w-full text-sm border rounded-md px-2 py-1.5 bg-background" />
                </div>
              </div>
            </div>
            <div className="p-4 border-t flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {!selectedVendorId
                  ? 'Select a vendor company above to enable "Send to Vendor".'
                  : selectedChecks.length === 0
                    ? 'Tick at least one verification check to enable "Send to Vendor".'
                    : 'The case goes to the vendor admin\'s unassigned queue.'}
              </p>
              <div className="flex gap-2 shrink-0">
                <button onClick={() => setBgvModalOpen(false)} disabled={bgvSubmitting} className="px-3 py-1.5 text-sm border rounded-md hover:bg-accent">Cancel</button>
                <button onClick={handleInitiateVendorBGV} disabled={bgvSubmitting || !selectedVendorId || selectedChecks.length === 0} title={!selectedVendorId ? 'Select a vendor company first' : ''} className="px-4 py-1.5 text-sm bg-teal-600 text-white rounded-md hover:bg-teal-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2">
                  {bgvSubmitting ? <><FiLoader className="h-4 w-4 animate-spin" /> Sending…</> : <><FiShield className="h-4 w-4" /> Send to Vendor</>}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
