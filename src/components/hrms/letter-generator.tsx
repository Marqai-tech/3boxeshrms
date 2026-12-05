'use client';

/**
 * R74 — shared letter-generation button + preview modal for module
 * integrations. Drop into any module row/detail that should issue an HR letter:
 *   <GenerateLetterButton type="offer_letter" sourceModule="recruitment"
 *     sourceId={candidate.id} recipientName={candidate.name}
 *     data={{ jobTitle: job.title, department, ctc, joiningDate }} />
 * It POSTs to /api/hr-letters/letters (template by id/type → company default →
 * built-in standard), merges the data on the company letterhead, persists the
 * letter and offers Print / Save (PDF via print dialog).
 */
import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { FiMaximize2, FiMinimize2, FiPrinter, FiSend, FiX } from 'react-icons/fi';
import { getAuthHeaders } from '@/lib/token-storage';
import { letterTypeMeta } from '@/lib/hr-letters-catalog';

export interface GenerateLetterButtonProps {
  type: string;
  sourceModule?: string;
  sourceId?: string;
  employeeId?: string;
  recipientName?: string;
  data?: Record<string, unknown>;
  label?: string;
  className?: string;
}

export function GenerateLetterButton({ type, sourceModule, sourceId, employeeId, recipientName, data, label, className }: GenerateLetterButtonProps) {
  const [busy, setBusy] = useState(false);
  const [letter, setLetter] = useState<{ id: string; title: string; content: string } | null>(null);
  const meta = letterTypeMeta(type);

  const generate = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/hr-letters/letters', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ type, sourceModule, sourceId, employeeId, recipientName, data }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error || `HTTP ${res.status}`);
      setLetter({ id: d.letter.id, title: d.letter.title, content: d.letter.content });
      toast.success(`${meta?.label || 'Letter'} generated${d.persisted === false ? '' : ' and saved to HR Letters'}`);
    } catch (e) {
      toast.error((e as Error).message || 'Letter generation failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        onClick={generate}
        disabled={busy}
        title={`Generate ${meta?.label || type} from the ${meta?.moduleLabel || 'HR Letters'} module`}
        className={className || 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100 text-xs font-semibold transition-colors disabled:opacity-50'}
      >
        <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>
        {busy ? 'Generating…' : (label || `Generate ${meta?.label || 'Letter'}`)}
      </button>
      {letter && <LetterPreviewModal letter={letter} onClose={() => setLetter(null)} />}
    </>
  );
}

/**
 * R81 — the preview modal now has a dedicated VIEW mode: "View Full Screen"
 * blows the letter up to the whole window (A4 page centred, scrollable,
 * Esc or ✕ to exit), so the letter can actually be read enlarged instead of
 * squinting at the in-dialog iframe. Print / Save PDF works from both modes.
 * R82 — optional onSend hook renders a "Send by email" button next to the
 * toolbar actions (used by the HR Letters page for the email + Direct
 * Offline Hire flow).
 */
export function LetterPreviewModal({ letter, onClose, onSend }: { letter: { id: string; title: string; content: string }; onClose: () => void; onSend?: () => void }) {
  const [fullscreen, setFullscreen] = useState(false);

  const print = () => {
    try {
      const iframe = document.getElementById('letter-preview-frame') as HTMLIFrameElement | null;
      iframe?.contentWindow?.focus();
      iframe?.contentWindow?.print();
    } catch { window.print(); }
  };

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFullscreen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen]);

  const toolbar = (fs: boolean) => (
    <div className={`flex items-center gap-2 ${fs ? 'px-4 py-2.5 bg-white shadow-md rounded-xl' : ''}`}>
      <button onClick={() => setFullscreen(!fs)}
        title={fs ? 'Exit full screen (Esc)' : 'View full screen'}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-50">
        {fs ? <FiMinimize2 className="w-3.5 h-3.5" /> : <FiMaximize2 className="w-3.5 h-3.5" />}
        {fs ? 'Exit full screen' : 'View Full Screen'}
      </button>
      <button onClick={print} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#16254E] text-white text-xs font-semibold hover:bg-[#1F3268]">
        <FiPrinter className="w-3.5 h-3.5" /> Print / Save PDF
      </button>
      {onSend && (
        <button onClick={onSend} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700">
          <FiSend className="w-3.5 h-3.5" /> Send by email
        </button>
      )}
      <button onClick={fs ? () => setFullscreen(false) : onClose}
        className="p-1.5 rounded-lg hover:bg-slate-100" title="Close">
        <FiX className="w-4 h-4 text-slate-500" />
      </button>
    </div>
  );

  if (fullscreen) {
    return (
      <div className="fixed inset-0 z-[70] bg-slate-300 flex flex-col">
        <div className="absolute top-3 right-3 z-10">{toolbar(true)}</div>
        <iframe
          id="letter-preview-frame"
          title={letter.title}
          srcDoc={letter.content}
          className="flex-1 w-full bg-slate-200 border-0"
        />
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200">
          <h3 className="font-semibold text-slate-800 text-sm truncate">{letter.title}</h3>
          {toolbar(false)}
        </div>
        <iframe
          id="letter-preview-frame"
          title={letter.title}
          srcDoc={letter.content}
          className="flex-1 w-full bg-slate-50"
        />
      </div>
    </div>
  );
}
