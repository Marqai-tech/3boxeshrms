'use client';

/* ═══════════════════════════════════════════════════════════════════════════
   Candidate Resume — resume-ONLY full page (candidate-resume.html, 2026-12).

   Reached from the candidate profile's "View Resume" button. The resume is
   shown alone (iframe + Download), with a "← Back to profile" return link.
   Inside the existing HRMS shell — no new sidebar, no modal.

   Endpoint: GET /api/recruitment/applications/[id]/resume  (Blob stream)
   ═══════════════════════════════════════════════════════════════════════════ */

import { useEffect, useState, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { FiFileText, FiDownload, FiLoader, FiAlertCircle, FiChevronLeft, FiChevronRight } from 'react-icons/fi';
import toast from 'react-hot-toast';
import { BackButton } from '@/components/hrms/BackButton';
import '../../../interview-mocks.css';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

const CARD_CLS = 'rounded-xl border border-slate-200 bg-white shadow-sm';
const BTN_PRI = 'inline-flex items-center justify-center gap-1.5 h-[32px] px-3.5 rounded-[8px] bg-green-600 text-white text-[11.5px] font-bold hover:bg-green-700 transition disabled:opacity-50';

export default function CandidateResumePage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const applicationId = params?.id || '';

  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadResume = useCallback(async (download: boolean) => {
    if (!applicationId) return;
    try {
      setLoading(true); setError('');
      const res = await fetch(`/api/recruitment/applications/${applicationId}/resume${download ? '?download=1' : ''}`, { headers: getAuthHeaders() });
      if (!res.ok) {
        let msg = 'Failed to load resume';
        try { const d = await res.json(); if (d?.error) msg = d.error; } catch { /* not json */ }
        setError(msg);
        return;
      }
      const blob = await res.blob();
      if (download) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'resume.pdf';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        toast.success('Resume downloaded');
        return;
      }
      setBlobUrl(prev => { if (prev) URL.revokeObjectURL(prev); return URL.createObjectURL(blob); });
    } catch {
      setError('Failed to load resume');
    } finally {
      setLoading(false);
    }
  }, [applicationId]);

  useEffect(() => {
    queueMicrotask(() => loadResume(false));
    return () => { if (blobUrl) URL.revokeObjectURL(blobUrl); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applicationId]);

  return (
    <div className="interview-mock fullmain resume-page">
      {/* breadcrumb + return link */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-400">
          <BackButton fallback="/interviews" /> Recruitment <FiChevronRight className="h-3 w-3" /> Candidate Profile <FiChevronRight className="h-3 w-3" /> Resume
        </div>
        <button
          onClick={() => router.push(`/interviews/candidate/${encodeURIComponent(applicationId)}`)}
          className="inline-flex items-center gap-1.5 rounded-[8px] border border-slate-300 bg-white px-3 h-[30px] text-[11px] font-bold text-slate-600 hover:bg-slate-50 transition"
          title="Return to the candidate profile"
        >
          <FiChevronLeft className="h-3.5 w-3.5" /> Back to profile
        </button>
      </div>

      {/* title row */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-green-50 text-green-700"><FiFileText className="h-4.5 w-4.5" /></span>
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-slate-900">Resume</h1>
            <p className="text-[11.5px] text-slate-500">The document this candidate attached to their application.</p>
          </div>
        </div>
        <button className={BTN_PRI} onClick={() => loadResume(true)} disabled={loading}>
          <FiDownload className="h-3.5 w-3.5" /> Download resume ↓
        </button>
      </div>

      {/* the document, alone */}
      <div className={CARD_CLS}>
        {loading ? (
          <div className="flex h-[72vh] min-h-[420px] flex-col items-center justify-center gap-2.5 text-slate-500">
            <FiLoader className="h-5 w-5 animate-spin" />
            <p className="text-[12px] font-semibold">Loading resume…</p>
          </div>
        ) : error ? (
          <div className="flex h-[50vh] flex-col items-center justify-center gap-2 text-center">
            <FiAlertCircle className="h-8 w-8 text-red-400" />
            <p className="text-[13px] font-bold text-red-600">{error}</p>
            <p className="text-[11px] text-slate-400">Go back to the profile and use Download, or try again in a moment.</p>
          </div>
        ) : blobUrl ? (
          <iframe src={blobUrl} title="Candidate resume" className="h-[78vh] min-h-[480px] w-full rounded-xl bg-white" />
        ) : null}
      </div>
    </div>
  );
}
