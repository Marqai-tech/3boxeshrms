'use client';

/* Shared UI atoms for the Attendance Policy Rules wizard.
 * Design cloned from the uploaded screen specification: white rounded cards,
 * green (emerald) primary accents, red asterisks for required fields, helper
 * text under inputs, full-width bordered toggle rows, segmented controls and
 * the 7-day week-off chip map. */

import { useRef, useState } from 'react';
import { FiCheck, FiEdit3, FiFileText, FiX } from 'react-icons/fi';

/* ── card shell ── */
export function Card({
  title,
  description,
  badge,
  children,
}: {
  title: string;
  description?: string;
  badge?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="flex items-center justify-center w-9 h-9 rounded-lg bg-emerald-100 text-emerald-700 shrink-0">
            <FiEdit3 className="w-4.5 h-4.5" />
          </span>
          <div>
            <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
            {description ? <p className="text-sm text-slate-500 mt-1 max-w-3xl">{description}</p> : null}
          </div>
        </div>
        {badge ? (
          <span className="shrink-0 inline-flex items-center px-3 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200">
            {badge}
          </span>
        ) : null}
      </div>
      <div className="mt-6">{children}</div>
    </div>
  );
}

/* ── field shell: label wraps the control so label↔input stay associated ── */
export function Field({
  label,
  required,
  helper,
  error,
  children,
}: {
  label: string;
  required?: boolean;
  helper?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="block mb-1.5">
        <span className="block text-sm font-medium text-slate-700">
          {label}
          {required ? <span className="text-red-500 ml-0.5">*</span> : null}
        </span>
        {children}
      </label>
      {error ? (
        <p className="text-xs text-red-600 mt-1">{error}</p>
      ) : helper ? (
        <p className="text-xs text-slate-400 mt-1">{helper}</p>
      ) : null}
    </div>
  );
}

const inputCls =
  'w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 ' +
  'focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100 disabled:bg-slate-50';

export function TextInput({
  value,
  onChange,
  placeholder,
  type = 'text',
  error,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  error?: boolean;
}) {
  return (
    <input
      type={type}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className={inputCls + (error ? ' border-red-400' : '')}
    />
  );
}

export function TextArea({
  value,
  onChange,
  rows = 4,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  placeholder?: string;
}) {
  return (
    <textarea
      value={value}
      rows={rows}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-900 focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
    />
  );
}

/* Number input that allows typing (decimals, partial input) and commits a
 * parsed number through `parse` whenever it is valid. Mirrors the value prop
 * when it changes externally (prefill, unit switch). */
export function NumberInput({
  value,
  parse,
  onCommit,
  placeholder,
  error,
}: {
  value: string;
  parse: (s: string) => number | null;
  onCommit: (n: number) => void;
  placeholder?: string;
  error?: boolean;
}) {
  const [text, setText] = useState(value);
  const [prev, setPrev] = useState(value);
  if (value !== prev) {
    setPrev(value);
    if (text !== value) setText(value);
  }
  const handle = (s: string) => {
    setText(s);
    const n = parse(s);
    if (n !== null && Number.isFinite(n)) onCommit(n);
  };
  const normalize = () => {
    const n = parse(text);
    if (n === null || !Number.isFinite(n)) setText(value);
  };
  return (
    <input
      type="text"
      inputMode="decimal"
      value={text}
      placeholder={placeholder}
      onChange={(e) => handle(e.target.value)}
      onBlur={normalize}
      className={inputCls + (error ? ' border-red-400' : '')}
    />
  );
}

export function SelectInput({
  value,
  onChange,
  options,
  error,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  error?: boolean;
  disabled?: boolean;
}) {
  return (
    <select
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className={inputCls + ' appearance-none pr-8 ' + (error ? ' border-red-400' : '') + (disabled ? ' opacity-60 cursor-not-allowed' : '')}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/* ── segmented control (Hours / Minutes, Work Timing / TimeLine) ── */
export function Segmented({
  options,
  value,
  onChange,
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5 h-10 items-center">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={
            'px-4 h-9 rounded-md text-sm font-medium transition-colors ' +
            (value === o.value
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-slate-600 hover:text-slate-900')
          }
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ── toggle ── */
export function Toggle({ checked, onChange }: { checked: boolean; onChange: () => void }) {
  return (
    <button
      type="button"
      onClick={onChange}
      aria-pressed={checked}
      className={
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ' +
        (checked ? 'bg-emerald-500' : 'bg-slate-200')
      }
    >
      <span
        className={
          'inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ' +
          (checked ? 'translate-x-6' : 'translate-x-1')
        }
      />
    </button>
  );
}

/* full-width bordered toggle row: toggle left, label + description right */
export function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <div className="flex items-start gap-4 border border-slate-200 rounded-xl p-4">
      <Toggle checked={checked} onChange={onChange} />
      <div>
        <p className="text-sm font-medium text-slate-800">{label}</p>
        {description ? <p className="text-xs text-slate-500 mt-0.5">{description}</p> : null}
      </div>
    </div>
  );
}

/* ── day chip map (change 6: interactive) ──
 * Click a day to toggle it between Weekly off and Working — companies with
 * rotational week-offs can pick any subset of days. */
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function DayToggleChips({
  offDays,
  onToggle,
}: {
  offDays: string[];
  onToggle: (day: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {DAYS.map((d) => {
        const off = offDays.includes(d);
        return (
          <button
            key={d}
            type="button"
            onClick={() => onToggle(d)}
            aria-pressed={off}
            className={
              'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ' +
              (off
                ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100')
            }
          >
            {off ? <FiX className="w-3 h-3" /> : <FiCheck className="w-3 h-3" />}
            {d}
            <span className="font-normal text-slate-400">{off ? 'Weekly off' : 'Working'}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ── field header with a required-toggle (change 2) ──
 * ON  = the field below becomes mandatory AND is applied in the policy rule
 *       validation and management of the rules for employee behaviour.
 * OFF = the field below is disabled entirely. */
export function FieldLabelToggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <div className="flex items-center justify-between mb-1.5">
      <span className="text-sm font-medium text-slate-700">
        {label}
        {checked ? <span className="text-red-500 ml-0.5">*</span> : null}
      </span>
      <span className="flex items-center gap-2">
        <span className={'text-xs ' + (checked ? 'text-emerald-600 font-medium' : 'text-slate-400')}>
          {checked ? 'Required & applied' : 'Optional'}
        </span>
        <Toggle checked={checked} onChange={onChange} />
      </span>
    </div>
  );
}

/* ── policy document attachment row (metadata only) ── */
export function DocumentField({
  document,
  onPick,
  onRemove,
}: {
  document: { name: string; size: number } | null;
  onPick: (file: File) => void;
  onRemove: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const kb = document ? Math.max(1, Math.round(document.size / 1024)) : 0;
  return (
    <div>
      <input
        ref={ref}
        type="file"
        accept=".pdf,.doc,.docx"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onPick(f);
          e.target.value = '';
        }}
      />
      {document ? (
        <div className="flex items-center gap-3 border border-slate-200 rounded-xl px-4 py-3">
          <FiFileText className="w-5 h-5 text-emerald-600 shrink-0" />
          <span className="text-sm text-slate-700 truncate">
            {document.name} · {kb} KB
          </span>
          <button
            type="button"
            onClick={() => ref.current?.click()}
            className="ml-auto text-xs font-medium text-emerald-700 hover:underline"
          >
            Replace
          </button>
          <button
            type="button"
            onClick={onRemove}
            aria-label="Remove document"
            className="text-slate-400 hover:text-red-500"
          >
            <FiX className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => ref.current?.click()}
          className="w-full border border-dashed border-slate-300 rounded-xl px-4 py-3 text-sm text-slate-500 hover:border-emerald-400 hover:text-emerald-600"
        >
          + Attach policy document (PDF / Word)
        </button>
      )}
    </div>
  );
}
