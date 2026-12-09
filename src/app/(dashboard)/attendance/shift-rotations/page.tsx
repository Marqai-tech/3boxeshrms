'use client'

/**
 * Shift Rotation — Master submenu page (menu list.png: "Shift Rotation").
 *
 * Menu entry ships first so the Masters section matches the reference; the
 * rotation builder UI (pattern cycles, rotation calendars) is the next
 * screen in the series and this page is its landing point. Shows the
 * existing shifts so admins see what rotations will cycle through.
 */

import { FiRepeat, FiSettings } from 'react-icons/fi'
import { useCompanyData, fmtTime } from '@/components/company/useCompanyData'

function TableWrapper({ title, icon, count, children }: { title: string; icon: React.ReactNode; count: number; children: React.ReactNode }) {
  return (
    <div className="thb-card overflow-hidden">
      <div className="px-4 py-3 border-b border-thb-border bg-slate-50/50 flex items-center gap-2">
        {icon}
        <h3 className="text-sm font-semibold text-thb-text-primary">{title}</h3>
        <span className="text-xs text-thb-text-muted">({count})</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full">{children}</table>
      </div>
    </div>
  )
}

const TH = ({ children, className = '' }: { children: React.ReactNode; className?: string }) => <th className={`text-left px-4 py-3 text-xs font-semibold text-thb-text-secondary uppercase tracking-wider border-b border-thb-border bg-slate-50/50 ${className}`}>{children}</th>
const TD = ({ children, className = '' }: { children: React.ReactNode; className?: string }) => <td className={`px-4 py-3 text-sm text-thb-text-secondary border-b border-thb-border/50 ${className}`}>{children}</td>

export default function ShiftRotationPage() {
  const { shifts, loading } = useCompanyData()

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-violet-500 to-indigo-600 flex items-center justify-center shadow-md">
          <FiRepeat className="w-5 h-5 text-white" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-thb-text-primary">Shift Rotation</h1>
          <p className="text-sm text-thb-text-secondary">Rotate employees through shifts on a repeating cycle (morning → evening → night)</p>
        </div>
      </div>

      {/* Rotation builder lands next — placeholder states the plan */}
      <div className="thb-card p-6">
        <h2 className="text-base font-semibold text-thb-text-primary mb-2">Rotation builder — coming next</h2>
        <p className="text-sm text-thb-text-secondary leading-relaxed max-w-2xl">
          This is the landing page for the Shift Rotation submenu from the Masters menu. The rotation
          builder (cycle pattern, rotation start, employees per rotation group) is the next screen in
          the series and will be built here without touching any other module. Below are the shifts a
          rotation will cycle through.
        </p>
      </div>

      {/* Rotatable shifts */}
      {loading.shifts ? (
        <div className="flex items-center justify-center py-12"><FiSettings className="w-8 h-8 animate-spin text-teal-400" /></div>
      ) : (
        <TableWrapper title="Rotatable Shifts" icon={<FiRepeat className="w-4 h-4 text-teal-500" />} count={shifts.length}>
          <thead><tr><TH>Shift</TH><TH>Window</TH><TH>Status</TH></tr></thead>
          <tbody>
            {shifts.length === 0 ? (
              <tr><td colSpan={3} className="px-4 py-10 text-center"><p className="text-thb-text-secondary text-sm">No shifts yet — create them under Shift Master first.</p></td></tr>
            ) : shifts.map(s => (
              <tr key={s.id} className="hover:bg-slate-50/50 transition-colors">
                <TD className="font-medium text-thb-text-primary">{s.name}</TD>
                <TD>{fmtTime(s.startTime)} – {fmtTime(s.endTime)}</TD>
                <TD><span className="text-xs text-thb-text-muted capitalize">{s.status}</span></TD>
              </tr>
            ))}
          </tbody>
        </TableWrapper>
      )}
    </div>
  )
}
