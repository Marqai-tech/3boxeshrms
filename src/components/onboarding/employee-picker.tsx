'use client';

/**
 * TASK 2-d2 — shared onboarding helpers + employee picker.
 *
 * The standalone onboarding screens (joining-documents, assets, finance,
 * manager-buddy, training, policies, follow-ups, completion) all follow the
 * same pattern: pick an employee (or arrive via ?employeeId=), then load that
 * employee's slice of onboarding data. This module keeps the picker + auth
 * header + date formatting identical across those screens.
 *
 * Picker data source: GET /api/onboarding/employees?limit=300 (same endpoint
 * the list screen uses; returns { rows, counts, employees }).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, Loader2, RefreshCw, Search, Users, X } from 'lucide-react';

export function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

export function fmtDate(d: string | null | undefined) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

export interface OnboardingEmployee {
  id: string;
  employeeId: string;
  name: string;
  email?: string | null;
  department?: string | null;
  designation?: string | null;
  dateOfJoining?: string | null;
  onboardingStatus?: string;
  buddy?: string | null;
  manager?: string | null;
}

/** Loads the onboarding employee roster once, on demand. */
export function useOnboardingEmployees() {
  const [list, setList] = useState<OnboardingEmployee[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/onboarding/employees?limit=300', { headers: getAuthHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load onboarding employees');
      setList((json.rows || json.employees || []) as OnboardingEmployee[]);
      setLoaded(true);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load onboarding employees');
    } finally {
      setLoading(false);
    }
  }, []);

  return { list, loading, loaded, error, load };
}

interface PickerProps {
  value: string;
  /** Called with the picked employee (or null when cleared). */
  onPick: (emp: OnboardingEmployee | null) => void;
  placeholder?: string;
  disabled?: boolean;
}

/**
 * Searchable employee select — click opens a search panel; picking a row
 * calls onPick. Renders the current selection with a clear (X) button.
 */
export function EmployeePicker({ value, onPick, placeholder = 'Select an onboarding employee…', disabled }: PickerProps) {
  const { list, loading, loaded, error, load } = useOnboardingEmployees();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const boxRef = useRef<HTMLDivElement>(null);

  const selected = list.find(e => e.id === value) || null;

  useEffect(() => {
    if (open && !loaded && !loading) load();
  }, [open, loaded, loading, load]);

  /* Close on outside click */
  useEffect(() => {
    if (!open) return;
    const onDoc = (ev: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(ev.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const s = search.trim().toLowerCase();
  const filtered = s
    ? list.filter(e => [e.name, e.employeeId, e.department, e.designation].some(v => String(v || '').toLowerCase().includes(s)))
    : list;

  return (
    <div ref={boxRef} className="relative w-full max-w-md">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen(o => !o)}
        className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm hover:border-emerald-300 disabled:opacity-50"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Users className="h-4 w-4 flex-shrink-0 text-emerald-600" />
          {selected ? (
            <span className="truncate font-semibold text-slate-800">
              {selected.name} <span className="font-mono text-xs font-normal text-slate-400">{selected.employeeId}</span>
            </span>
          ) : (
            <span className="truncate text-slate-400">{placeholder}</span>
          )}
        </span>
        <ChevronDown className={`h-4 w-4 flex-shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {selected && (
        <button
          type="button"
          title="Clear selection"
          onClick={() => onPick(null)}
          className="absolute -right-2 -top-2 rounded-full border border-slate-200 bg-white p-0.5 text-slate-400 shadow-sm hover:text-rose-600"
        >
          <X className="h-3 w-3" />
        </button>
      )}

      {open && (
        <div className="absolute z-50 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
          <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2">
            <Search className="h-3.5 w-3.5 text-slate-400" />
            <input
              autoFocus
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search name, ID, department…"
              className="w-full text-sm outline-none placeholder:text-slate-400"
            />
            <button type="button" onClick={load} title="Reload list" className="text-slate-400 hover:text-emerald-600">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
          <div className="max-h-64 overflow-y-auto">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading employees…
              </div>
            ) : error ? (
              <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
                <p role="alert" className="text-sm text-rose-600">{error}</p>
                <button type="button" onClick={load} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"><RefreshCw className="h-3.5 w-3.5"/>Try again</button>
              </div>
            ) : filtered.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">
                {list.length === 0 ? 'No onboarding employees found' : 'No employees match the search'}
              </p>
            ) : (
              filtered.slice(0, 50).map(e => (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => { onPick(e); setOpen(false); setSearch(''); }}
                  className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-emerald-50 ${value === e.id ? 'bg-emerald-50 font-semibold text-emerald-800' : 'text-slate-700'}`}
                >
                  <span className="truncate">
                    {e.name}
                    <span className="ml-2 text-xs text-slate-400">{e.department || '—'}</span>
                  </span>
                  <span className="flex-shrink-0 font-mono text-[11px] text-slate-400">{e.employeeId}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
